//! The UI's message shape (AI SDK `UIMessage` JSON) and the operations a run
//! uses to change it.
//!
//! A run keeps a thread's messages as the UI's JSON so the UI can render and
//! store them as they are. Every change is an [`Op`]; the run applies it to its
//! own copy and sends it to the UI, which applies it the same way (see
//! `applyOp` in the desktop app's `sessions.ts`).

use std::collections::{BTreeMap, HashMap};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::message::{ChatEvent, Message, Part, Role};
use crate::office;
use crate::store::blob_sha;

/// Result given for a tool call the user moved on from; providers reject a call without one.
pub const UNANSWERED: &str = "No result: the user continued the conversation instead.";
/// A tool output's field for its card alone, kept in the thread but not sent to the model.
const CARD_ONLY: &str = "cardOnly";
pub const STOPPED: &str = "Stopped by the user.";
/// Media type of a folder attachment: one text blob holding all its files.
pub const FOLDER_MEDIA_TYPE: &str = "text/x-sush-folder";

/// A change to a thread's messages. Everything but `Reset` and `Push` targets the last message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Op {
    Reset { messages: Vec<Value> },
    Push { message: Value },
    PushPart { part: Value },
    AppendText { index: usize, delta: String },
    SetPart { index: usize, part: Value },
    /// Shallow-merged into the message's metadata.
    SetMetadata { metadata: Value },
}

pub fn apply(messages: &mut Vec<Value>, op: &Op) {
    match op {
        Op::Reset { messages: m } => *messages = m.clone(),
        Op::Push { message } => messages.push(message.clone()),
        _ => {
            let Some(last) = messages.last_mut().and_then(Value::as_object_mut) else { return };
            match op {
                Op::PushPart { part } => {
                    if let Some(parts) = last.entry("parts").or_insert_with(|| json!([])).as_array_mut() {
                        parts.push(part.clone());
                    }
                }
                Op::AppendText { index, delta } => {
                    if let Some(Value::String(text)) = last.get_mut("parts").and_then(|p| p.get_mut(*index)).and_then(|p| p.get_mut("text")) {
                        text.push_str(delta);
                    }
                }
                Op::SetPart { index, part } => {
                    if let Some(slot) = last.get_mut("parts").and_then(|p| p.get_mut(*index)) {
                        *slot = part.clone();
                    }
                }
                Op::SetMetadata { metadata } => {
                    let target = last.entry("metadata").or_insert_with(|| json!({}));
                    if !target.is_object() {
                        *target = json!({});
                    }
                    if let (Some(target), Some(source)) = (target.as_object_mut(), metadata.as_object()) {
                        for (k, v) in source {
                            target.insert(k.clone(), v.clone());
                        }
                    }
                }
                Op::Reset { .. } | Op::Push { .. } => unreachable!(),
            }
        }
    }
}

/// A random id for a new message, like the AI SDK's.
pub fn new_id() -> String {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).expect("system random source");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn role(message: &Value) -> Option<&str> {
    message.get("role").and_then(Value::as_str)
}

pub fn parts(message: &Value) -> &[Value] {
    message.get("parts").and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// Metadata key on the message "Compact now" adds: its text summarises the
/// conversation before it, which the model no longer reads.
pub const COMPACTION: &str = "compaction";

pub fn is_compaction(message: &Value) -> bool {
    message.get("metadata").and_then(|m| m.get(COMPACTION)).is_some_and(|c| !c.is_null())
}

/// What the model reads in place of the messages a summary replaced.
fn compaction_text(summary: &str) -> String {
    format!(
        "<conversation-summary>\nThe conversation so far was compacted to save context. This summary replaces the \
         earlier messages; carry on from it without mentioning the compaction.\n\n{summary}\n</conversation-summary>"
    )
}

/// A tool call as the model made it.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub input: Value,
}

/// Tool calls in the last message that are waiting for a result, with their part index.
pub fn unresolved_calls(messages: &[Value]) -> Vec<(usize, ToolCall)> {
    let Some(last) = messages.last().filter(|m| role(m) == Some("assistant")) else { return Vec::new() };
    parts(last)
        .iter()
        .enumerate()
        .filter(|(_, p)| str_at(p, "type") == Some("dynamic-tool") && str_at(p, "state") == Some("input-available"))
        .map(|(i, p)| {
            let call = ToolCall {
                id: str_at(p, "toolCallId").unwrap_or_default().into(),
                name: str_at(p, "toolName").unwrap_or_default().into(),
                input: p.get("input").cloned().unwrap_or_else(|| json!({})),
            };
            (i, call)
        })
        .collect()
}

/// The part for a tool call with its result.
pub fn tool_result_part(call: &ToolCall, result: Result<Value, String>) -> Value {
    match result {
        Ok(output) => json!({
            "type": "dynamic-tool", "toolName": call.name, "toolCallId": call.id,
            "state": "output-available", "input": call.input, "output": output,
        }),
        Err(error_text) => json!({
            "type": "dynamic-tool", "toolName": call.name, "toolCallId": call.id,
            "state": "output-error", "input": call.input, "errorText": error_text,
        }),
    }
}

fn str_at<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

// --- streaming a step ---------------------------------------------------------------

/// Token usage a message's earlier steps reported. Each step re-reads the whole
/// conversation, so `inputTokens` (what was billed) grows with every step, while
/// `contextTokens` (the last step's input) is how big the conversation is.
///
/// Some providers (xAI) bill a whole request at a higher rate once its prompt
/// reaches [`LONG_CONTEXT`] tokens, so the steps that did are also counted on
/// their own (`longInputTokens`, `longOutputTokens`, `longCachedInputTokens`,
/// part of the totals) for the UI to price.
#[derive(Debug, Default, Clone, Copy)]
struct Tally {
    input: u64,
    output: u64,
    cached: u64,
    steps: u64,
    long_input: u64,
    long_output: u64,
    long_cached: u64,
}

/// The prompt size from which long-context pricing applies to a request.
const LONG_CONTEXT: u64 = 200_000;

impl Tally {
    fn metadata(self, input: Option<u64>, output: Option<u64>, cached: Option<u64>) -> Value {
        let mut m = Map::new();
        if let Some(input) = input {
            m.insert("inputTokens".into(), json!(self.input + input));
            m.insert("contextTokens".into(), json!(input));
        }
        if let Some(output) = output {
            m.insert("outputTokens".into(), json!(self.output + output));
        }
        if cached.is_some() || self.cached > 0 {
            m.insert("cachedInputTokens".into(), json!(self.cached + cached.unwrap_or(0)));
        }
        let long = input.is_some_and(|n| n >= LONG_CONTEXT);
        let this = |n: Option<u64>| if long { n.unwrap_or(0) } else { 0 };
        for (key, prior, step) in [
            ("longInputTokens", self.long_input, this(input)),
            ("longOutputTokens", self.long_output, this(output)),
            ("longCachedInputTokens", self.long_cached, this(cached)),
        ] {
            if prior + step > 0 {
                m.insert(key.into(), json!(prior + step));
            }
        }
        m.insert("steps".into(), json!(self.steps + 1));
        Value::Object(m)
    }
}

/// Turns one model step's events into ops on the assistant message: opens and
/// closes text, reasoning and tool parts as events arrive.
pub struct StepBuilder {
    /// Number of parts in the message, i.e. the index the next part gets.
    len: usize,
    text: Option<(usize, String)>,
    reasoning: Option<(usize, String)>,
    /// By the provider's tool index: part index, call id, name, raw arguments.
    tools: BTreeMap<u32, (usize, String, String, String)>,
    /// How much of each call's arguments the UI has been shown, by tool index.
    shown: HashMap<u32, usize>,
    web: HashMap<String, (usize, Value)>,
    /// What the provider reported for this step: input, output, cached input.
    usage: Option<(Option<u64>, Option<u64>, Option<u64>)>,
    /// What earlier steps already reported on this message.
    prior: Tally,
    seq: usize,
    /// Set once the provider reports an error.
    pub error: Option<String>,
}

impl StepBuilder {
    pub fn new(parts_len: usize) -> Self {
        Self {
            len: parts_len,
            text: None,
            reasoning: None,
            tools: BTreeMap::new(),
            shown: HashMap::new(),
            web: HashMap::new(),
            usage: None,
            prior: Tally::default(),
            seq: 0,
            error: None,
        }
    }

    /// Continue a message whose earlier steps already reported usage, so its
    /// token counts cover every step the provider billed, not just the last.
    pub fn after(mut self, metadata: Option<&Value>) -> Self {
        let tokens = |key: &str| metadata.and_then(|m| m[key].as_u64()).unwrap_or(0);
        // Messages saved before steps were counted had at least one if they have usage.
        let steps = metadata.and_then(|m| m["steps"].as_u64()).unwrap_or(u64::from(tokens("outputTokens") > 0));
        self.prior = Tally {
            input: tokens("inputTokens"),
            output: tokens("outputTokens"),
            cached: tokens("cachedInputTokens"),
            steps,
            long_input: tokens("longInputTokens"),
            long_output: tokens("longOutputTokens"),
            long_cached: tokens("longCachedInputTokens"),
        };
        self
    }

    fn push(&mut self, ops: &mut Vec<Op>, part: Value) -> usize {
        ops.push(Op::PushPart { part });
        self.len += 1;
        self.len - 1
    }

    pub fn handle(&mut self, event: ChatEvent) -> Vec<Op> {
        let mut ops = Vec::new();
        match event {
            ChatEvent::TextDelta { delta } => {
                self.close_reasoning(&mut ops);
                if self.text.is_none() {
                    let i = self.push(&mut ops, json!({ "type": "text", "text": "", "state": "streaming" }));
                    self.text = Some((i, String::new()));
                }
                let (i, text) = self.text.as_mut().unwrap();
                text.push_str(&delta);
                ops.push(Op::AppendText { index: *i, delta });
            }
            ChatEvent::ReasoningDelta { delta } => {
                self.close_text(&mut ops);
                if self.reasoning.is_none() {
                    let i = self.push(&mut ops, json!({ "type": "reasoning", "text": "", "state": "streaming" }));
                    self.reasoning = Some((i, String::new()));
                }
                let (i, text) = self.reasoning.as_mut().unwrap();
                text.push_str(&delta);
                ops.push(Op::AppendText { index: *i, delta });
            }
            ChatEvent::ReasoningItem { item } => {
                self.close_text(&mut ops);
                // With no summary streamed, it gets a part of its own, which the UI doesn't show while empty.
                let (index, text) = match self.reasoning.take() {
                    Some(open) => open,
                    None => (self.push(&mut ops, json!({ "type": "reasoning", "text": "", "state": "done" })), String::new()),
                };
                ops.push(Op::SetPart { index, part: json!({ "type": "reasoning", "text": text, "state": "done", "item": item }) });
            }
            ChatEvent::ToolCallDelta { index, id, name, args_delta } => {
                if !self.tools.contains_key(&index) {
                    let id = id.unwrap_or_else(|| {
                        self.seq += 1;
                        format!("call-{}", self.seq)
                    });
                    let name = name.unwrap_or_else(|| "unknown".into());
                    let i = self.push(
                        &mut ops,
                        json!({ "type": "dynamic-tool", "toolName": name, "toolCallId": id, "state": "input-streaming" }),
                    );
                    self.tools.insert(index, (i, id, name, String::new()));
                }
                let (i, id, name, args) = self.tools.get_mut(&index).unwrap();
                args.push_str(&args_delta);
                // The input so far, so a doc, artifact or deck being written shows as it's written, as text does.
                // Every so often rather than every delta: each update carries the whole input.
                let shown = self.shown.entry(index).or_default();
                if args.len() >= *shown + STREAM_INPUT_EVERY {
                    if let Some(mut input) = partial_args(args) {
                        *shown = args.len();
                        strip_provider_citations_in(&mut input);
                        ops.push(Op::SetPart {
                            index: *i,
                            part: json!({ "type": "dynamic-tool", "toolName": name, "toolCallId": id, "state": "input-streaming", "input": input }),
                        });
                    }
                }
            }
            ChatEvent::ServerToolCall { id, name, input } => {
                // Text after a search belongs after it, so start a new text part.
                self.close_text(&mut ops);
                self.close_reasoning(&mut ops);
                let data = json!({ "name": name, "input": input, "sources": [] });
                let i = self.push(&mut ops, json!({ "type": "data-web", "id": id, "data": data }));
                self.web.insert(id, (i, data));
            }
            ChatEvent::WebSources { call_id, sources } => {
                if let Some((i, data)) = self.web.get_mut(&call_id) {
                    if let Some(list) = data["sources"].as_array_mut() {
                        list.extend(sources.into_iter().map(|s| json!({ "url": s.url, "title": s.title })));
                    }
                    ops.push(Op::SetPart { index: *i, part: json!({ "type": "data-web", "id": call_id, "data": data }) });
                }
            }
            ChatEvent::Citation { url, title, quote } => {
                // Cited text always comes first, so a text part is open; the marker goes right after it.
                if let Some((i, text)) = self.text.as_mut() {
                    // A notebook passage keeps the words cited, for its viewer to highlight.
                    let url = match quote {
                        Some(q) if url.starts_with(crate::notebooks::SOURCE_SCHEME) => crate::notebooks::with_quote(&url, &q),
                        _ => url,
                    };
                    let marker = citation_marker(&url, title.as_deref());
                    text.push_str(&marker);
                    ops.push(Op::AppendText { index: *i, delta: marker });
                }
            }
            ChatEvent::Usage { input_tokens, output_tokens, cached_input_tokens } => {
                self.usage = Some((input_tokens, output_tokens, cached_input_tokens));
            }
            ChatEvent::Finish { .. } => {}
            ChatEvent::Error { message } => self.error = Some(message),
        }
        ops
    }

    /// Normal end of the step: close open parts, hand over the tool calls and usage.
    pub fn finish(mut self) -> (Vec<Op>, Vec<ToolCall>) {
        let mut ops = Vec::new();
        self.close_text(&mut ops);
        self.close_reasoning(&mut ops);
        let mut calls = Vec::new();
        for (index, id, name, args) in std::mem::take(&mut self.tools).into_values() {
            let input = parse_args(&args);
            ops.push(Op::SetPart {
                index,
                part: json!({ "type": "dynamic-tool", "toolName": name, "toolCallId": id, "state": "input-available", "input": input }),
            });
            calls.push(ToolCall { id, name, input });
        }
        if let Some((input, output, cached)) = self.usage.filter(|(i, o, _)| i.is_some() || o.is_some()) {
            ops.push(Op::SetMetadata { metadata: self.prior.metadata(input, output, cached) });
        }
        (ops, calls)
    }

    /// Stopped or failed: close open text so it renders as finished.
    pub fn end(mut self) -> Vec<Op> {
        let mut ops = Vec::new();
        self.close_text(&mut ops);
        self.close_reasoning(&mut ops);
        ops
    }

    fn close_text(&mut self, ops: &mut Vec<Op>) {
        if let Some((index, text)) = self.text.take() {
            ops.push(Op::SetPart { index, part: json!({ "type": "text", "text": text, "state": "done" }) });
        }
    }

    fn close_reasoning(&mut self, ops: &mut Vec<Op>) {
        if let Some((index, text)) = self.reasoning.take() {
            ops.push(Op::SetPart { index, part: json!({ "type": "reasoning", "text": text, "state": "done" }) });
        }
    }
}

/// How many more bytes of a call's arguments it takes to show the UI its input again.
const STREAM_INPUT_EVERY: usize = 240;

/// Arguments still streaming in, read as far as they go: an open string or
/// container is closed, and a half-written key or value dropped. None until
/// there's an object to show.
fn partial_args(args: &str) -> Option<Value> {
    let mut stack: Vec<char> = Vec::new();
    let mut in_string = false;
    let mut escaped = false;
    // Where the text can be cut after a complete member, with the containers open there.
    let mut safe: Option<(usize, Vec<char>)> = None;
    let mut string_start = 0;
    for (at, c) in args.char_indices() {
        if in_string {
            match (escaped, c) {
                (true, _) => escaped = false,
                (false, '\\') => escaped = true,
                (false, '"') => in_string = false,
                _ => {}
            }
            continue;
        }
        match c {
            '"' => {
                in_string = true;
                string_start = at;
            }
            '{' => stack.push('}'),
            '[' => stack.push(']'),
            '}' | ']' => {
                stack.pop();
            }
            ',' => safe = Some((at, stack.clone())),
            _ => {}
        }
    }
    let close = |text: &str, open: &[char]| -> Option<Value> {
        let mut s = text.to_owned();
        s.extend(open.iter().rev());
        serde_json::from_str::<Value>(&s).ok().filter(Value::is_object)
    };
    if in_string {
        // Inside a value being written: keep it, minus a half-sent escape (`\`, or `\u` short of its four digits).
        let mut end = if escaped { args.len() - 1 } else { args.len() };
        let tail = &args[string_start..end];
        if let Some(u) = tail.rfind("\\u") {
            let digits = &tail[u + 2..];
            let backslashes = tail[..u + 1].chars().rev().take_while(|&c| c == '\\').count();
            if digits.len() < 4 && digits.chars().all(|c| c.is_ascii_hexdigit()) && backslashes % 2 == 1 {
                end = string_start + u;
            }
        }
        if let Some(v) = close(&format!("{}\"", &args[..end]), &stack) {
            return Some(v);
        }
    } else if let Some(v) = close(args.trim_end(), &stack) {
        return Some(v);
    }
    let (at, open) = safe?;
    close(&args[..at], &open)
}

fn parse_args(args: &str) -> Value {
    if args.is_empty() {
        return json!({});
    }
    let mut input = serde_json::from_str(args).unwrap_or_else(|_| Value::String(args.into()));
    strip_provider_citations_in(&mut input);
    input
}

/// OpenAI models with the built-in web search write citations as private-use
/// tokens (`\u{e200}cite\u{e202}turn12search0\u{e201}`) that point at results by an
/// id only OpenAI's own app resolves, and that changes with every search. In a tool
/// call's arguments (a doc, a file) they show as junk, and replayed to the model they
/// read as broken citations it then keeps rewriting the whole doc to fix. Drop them.
pub fn strip_provider_citations(s: &str) -> std::borrow::Cow<'_, str> {
    static MARKER: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new("[ \t]?\u{e200}[^\u{e201}\n]*\u{e201}|[\u{e200}-\u{e202}]").unwrap());
    MARKER.replace_all(s, "")
}

fn strip_provider_citations_in(v: &mut Value) {
    match v {
        Value::String(s) => {
            if let std::borrow::Cow::Owned(clean) = strip_provider_citations(s) {
                *s = clean;
            }
        }
        Value::Array(items) => items.iter_mut().for_each(strip_provider_citations_in),
        Value::Object(map) => map.values_mut().for_each(strip_provider_citations_in),
        _ => {}
    }
}

// --- citations ------------------------------------------------------------------------

/// The markdown written into the text stream for one citation (`citations.ts` renders it).
pub fn citation_marker(url: &str, title: Option<&str>) -> String {
    let mut href = String::with_capacity(url.len());
    for c in url.chars() {
        if c.is_whitespace() || c == '(' || c == ')' {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                href.push_str(&format!("%{b:02X}"));
            }
        } else {
            href.push(c);
        }
    }
    match title {
        Some(t) => format!(" [cite]({href} \"{}\")", t.replace('"', "'")),
        None => format!(" [cite]({href})"),
    }
}

/// Text without its citation markers, for sending back to the model.
pub fn strip_citations(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("[cite](") {
        let after = &rest[at + 7..];
        match marker_len(after) {
            Some(len) => {
                let mut kept = &rest[..at];
                if let Some(c) = kept.chars().last().filter(|c| c.is_whitespace()) {
                    kept = &kept[..kept.len() - c.len_utf8()];
                }
                out.push_str(kept);
                rest = &after[len..];
            }
            None => {
                out.push_str(&rest[..at + 7]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Length of `href)` or `href "title")` at the start of `s`.
fn marker_len(s: &str) -> Option<usize> {
    let href = s.find(|c: char| c.is_whitespace() || c == ')')?;
    if href == 0 {
        return None;
    }
    let rest = &s[href..];
    if rest.starts_with(')') {
        return Some(href + 1);
    }
    let title = rest.strip_prefix(" \"")?;
    let end = title.find('"')?;
    title[end + 1..].starts_with(')').then(|| href + 2 + end + 2)
}

// --- for the model --------------------------------------------------------------------

/// UI messages as the provider sees them. `expansions` replaces the first text
/// of user messages by id: `/skill` and `@connector` expanded by the UI.
///
/// An assistant reply that took several steps (call tools, read results, go
/// on) is one UI message; it's split at each `step-start` so the model sees
/// each step's calls followed by their results, in order. Sent as one message,
/// every call of the reply would look like one parallel batch, and the model
/// loses track of which calls it already made.
pub fn to_core(messages: &[Value], expansions: &HashMap<String, String>) -> Vec<Message> {
    let mut out = Vec::new();
    // A compacted thread starts, for the model, at its latest summary; the
    // messages before it stay in the thread for the user to read.
    let from = messages.iter().rposition(is_compaction).unwrap_or(0);
    for m in &messages[from..] {
        if is_compaction(m) {
            let summary = self::parts(m).iter().filter_map(|p| str_at(p, "text")).collect::<Vec<_>>().join("\n\n");
            out.push(Message { role: Role::User, parts: vec![Part::Text { text: compaction_text(&summary) }] });
            continue;
        }
        let role = match role(m) {
            Some("user") => Role::User,
            Some("assistant") => Role::Assistant,
            Some("system") => Role::System,
            _ => continue,
        };
        let id = str_at(m, "id").unwrap_or_default();
        let mut first_text = true;
        let mut parts = Vec::new();
        for p in self::parts(m) {
            match str_at(p, "type") {
                Some("step-start") if role == Role::Assistant => {
                    if !parts.is_empty() {
                        out.push(Message { role, parts: std::mem::take(&mut parts) });
                    }
                }
                Some("text") => {
                    let raw = str_at(p, "text").unwrap_or_default();
                    let text = match role {
                        Role::User if first_text => expansions.get(id).cloned().unwrap_or_else(|| raw.into()),
                        Role::Assistant => strip_citations(raw),
                        _ => raw.into(),
                    };
                    first_text = false;
                    if !text.is_empty() {
                        parts.push(Part::Text { text });
                    }
                }
                Some("reasoning") => parts.push(Part::Reasoning {
                    text: str_at(p, "text").unwrap_or_default().into(),
                    item: p.get("item").filter(|v| !v.is_null()).cloned(),
                }),
                Some("file") => {
                    let url = str_at(p, "url").unwrap_or_default();
                    let media_type = str_at(p, "mediaType").unwrap_or_default();
                    if let Some(part) = file_part(url, media_type, str_at(p, "filename")) {
                        parts.push(part);
                    }
                }
                Some("dynamic-tool") => {
                    let id = str_at(p, "toolCallId").unwrap_or_default().to_string();
                    parts.push(Part::ToolCall {
                        id: id.clone(),
                        name: str_at(p, "toolName").unwrap_or_default().into(),
                        input: p.get("input").filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!({})),
                    });
                    let (output, is_error) = match str_at(p, "state") {
                        Some("output-available") => {
                            let mut output = p.get("output").cloned().unwrap_or(Value::Null);
                            if let Some(fields) = output.as_object_mut() {
                                fields.remove(CARD_ONLY);
                            }
                            (output, false)
                        }
                        Some("output-error") => (json!(str_at(p, "errorText").unwrap_or_default()), true),
                        _ => (json!(UNANSWERED), true),
                    };
                    parts.push(Part::ToolResult { call_id: id, output, is_error });
                }
                _ => {}
            }
        }
        if !parts.is_empty() {
            out.push(Message { role, parts });
        }
    }
    out
}

/// An attachment as the model sees it: images and PDFs natively, text inline.
fn file_part(url: &str, media_type: &str, filename: Option<&str>) -> Option<Part> {
    let name = filename.unwrap_or("attachment").to_string();
    // Stored attachments stay URLs here; the host reads their bytes when sending.
    if blob_sha(url).is_some() {
        return if media_type.starts_with("image/") {
            Some(Part::Image { media_type: media_type.into(), data: url.into() })
        } else if media_type == "application/pdf" {
            Some(Part::Document { media_type: media_type.into(), data: url.into(), name: Some(name) })
        } else {
            None
        };
    }
    let (data_type, data) = url.strip_prefix("data:")?.split_once(',')?;
    let data_type = data_type.strip_suffix(";base64")?;
    if data_type.is_empty() {
        return None;
    }
    if media_type.starts_with("image/") {
        return Some(Part::Image { media_type: data_type.into(), data: data.into() });
    }
    if media_type == "application/pdf" {
        return Some(Part::Document { media_type: data_type.into(), data: data.into(), name: Some(name) });
    }
    if let Some(kind) = office::kind(media_type, filename) {
        return Some(Part::Text { text: office_text(kind, &name, data) });
    }
    let text = if is_text_type(media_type) { decode_text(data) } else { None };
    let Some(text) = text else {
        let kind = if media_type.is_empty() { "unknown type" } else { media_type };
        return Some(Part::Text { text: format!("[Attached {name} ({kind}): this file type can't be read.]") });
    };
    if media_type == FOLDER_MEDIA_TYPE {
        return Some(Part::Text { text });
    }
    Some(Part::Text { text: format!("<file name=\"{name}\">\n{text}\n</file>") })
}

/// An Office attachment converted to text. Models can't read the files themselves, nor send one
/// back, so a Word file comes with how to change it: `docx_edit`, which edits the file itself
/// into a new version the user sees beside the chat (`office::edit`).
fn office_text(kind: office::Kind, name: &str, base64: &str) -> String {
    let label = kind.label();
    let text = base64::engine::general_purpose::STANDARD.decode(base64).ok().and_then(|bytes| office::extract(kind, &bytes));
    let Some(text) = text else {
        return format!("[Attached {name} ({label}): its text couldn't be read. It may be empty, password-protected or damaged.]");
    };
    let mut out = format!("<file name=\"{name}\" type=\"{label}, converted to text\">\n{text}\n</file>");
    if kind == office::Kind::Word {
        out.push_str(&format!(
            "\n[To change this document, call docx_edit with file \"{name}\" (load it with tools_load first if it isn't \
             offered). It edits the Word file itself, keeping its layout and formatting, and the user sees each new \
             version beside the chat and can download it. Don't rewrite the document in your reply or as a doc unless \
             the user asks for a new document.]"
        ));
    }
    out
}

fn is_text_type(media_type: &str) -> bool {
    const APP: [&str; 10] = ["json", "xml", "javascript", "typescript", "x-yaml", "yaml", "toml", "x-sh", "sql", "graphql"];
    media_type.is_empty()
        || media_type.starts_with("text/")
        || media_type.strip_prefix("application/").is_some_and(|sub| APP.iter().any(|a| sub.starts_with(a)))
}

/// UTF-8 text, or None for binary data.
fn decode_text(base64: &str) -> Option<String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(base64).ok()?;
    if bytes.iter().take(8192).any(|&b| b == 0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

/// A conversation title from its first user message.
pub fn title_from(messages: &[Value]) -> Option<String> {
    let first = messages.iter().find(|m| role(m) == Some("user"))?;
    let text = parts(first).iter().find(|p| str_at(p, "type") == Some("text")).and_then(|p| str_at(p, "text"))?.trim();
    let line = text.lines().next().filter(|l| !l.is_empty())?;
    Some(if line.chars().count() > 60 { format!("{}…", line.chars().take(57).collect::<String>()) } else { line.into() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::message::WebSource;

    fn assistant() -> Vec<Value> {
        vec![json!({ "id": "a", "role": "assistant", "parts": [] })]
    }

    fn run(events: Vec<ChatEvent>) -> (Vec<Value>, Vec<ToolCall>) {
        let mut messages = assistant();
        let mut b = StepBuilder::new(0);
        for e in events {
            for op in b.handle(e) {
                apply(&mut messages, &op);
            }
        }
        let (ops, calls) = b.finish();
        for op in ops {
            apply(&mut messages, &op);
        }
        (messages, calls)
    }

    #[test]
    fn builds_text_reasoning_and_tool_parts() {
        let (messages, calls) = run(vec![
            ChatEvent::ReasoningDelta { delta: "think".into() },
            ChatEvent::TextDelta { delta: "Hel".into() },
            ChatEvent::TextDelta { delta: "lo".into() },
            ChatEvent::ToolCallDelta { index: 0, id: Some("c1".into()), name: Some("memory_write".into()), args_delta: "{\"pa".into() },
            ChatEvent::ToolCallDelta { index: 0, id: None, name: None, args_delta: "th\":\"profile\"}".into() },
            ChatEvent::Usage { input_tokens: Some(10), output_tokens: Some(5), cached_input_tokens: None },
        ]);
        assert_eq!(
            messages[0],
            json!({ "id": "a", "role": "assistant", "metadata": { "inputTokens": 10, "contextTokens": 10, "outputTokens": 5, "steps": 1 }, "parts": [
                { "type": "reasoning", "text": "think", "state": "done" },
                { "type": "text", "text": "Hello", "state": "done" },
                { "type": "dynamic-tool", "toolName": "memory_write", "toolCallId": "c1", "state": "input-available", "input": { "path": "profile" } },
            ]})
        );
        assert_eq!(calls, vec![ToolCall { id: "c1".into(), name: "memory_write".into(), input: json!({ "path": "profile" }) }]);
        assert_eq!(unresolved_calls(&messages).len(), 1);
    }

    #[test]
    fn partial_args_read_as_far_as_they_go() {
        assert_eq!(partial_args(r#"{"id":"d","content":"Hello wor"#), Some(json!({ "id": "d", "content": "Hello wor" })));
        assert_eq!(partial_args(r#"{"id":"d","con"#), Some(json!({ "id": "d" })));
        assert_eq!(partial_args(r#"{"id":"d","content":"#), Some(json!({ "id": "d" })));
        assert_eq!(partial_args(r#"{"content":"a\"b\"#), Some(json!({ "content": "a\"b" })));
        assert_eq!(partial_args(r#"{"content":"a\\"#), Some(json!({ "content": "a\\" })));
        assert_eq!(partial_args(r#"{"content":"caf\u00"#), Some(json!({ "content": "caf" })));
        assert_eq!(partial_args(r#"{"todos":[{"content":"x","status":"pen"#), Some(json!({ "todos": [{ "content": "x", "status": "pen" }] })));
        assert_eq!(partial_args(r#"{"edits":[{"find":"a"},{"fi"#), Some(json!({ "edits": [{ "find": "a" }] })));
        assert_eq!(partial_args(""), None);
        assert_eq!(partial_args(r#"{"id""#), None);
    }

    #[test]
    fn a_long_tool_input_streams_to_the_ui() {
        let mut messages = assistant();
        let mut b = StepBuilder::new(0);
        let body = "word ".repeat(200);
        let mut shown = Vec::new();
        let deltas = [r#"{"id":"d","title":"T","content":""#.to_string(), body[..500].to_string(), body[500..].to_string(), r#""}"#.to_string()];
        for (n, d) in deltas.into_iter().enumerate() {
            let id = (n == 0).then(|| "c1".to_string());
            let name = (n == 0).then(|| "doc_write".to_string());
            for op in b.handle(ChatEvent::ToolCallDelta { index: 0, id, name, args_delta: d }) {
                apply(&mut messages, &op);
                if let Some(c) = messages[0]["parts"][0]["input"]["content"].as_str() {
                    shown.push(c.len());
                }
            }
        }
        assert_eq!(messages[0]["parts"][0]["state"], "input-streaming");
        assert!(shown.len() >= 2 && shown.windows(2).all(|w| w[0] < w[1]), "{shown:?}");
        let (_, calls) = b.finish();
        assert_eq!(calls[0].input["content"], json!(body));
    }

    #[test]
    fn provider_citation_tokens_are_dropped_from_tool_input() {
        let args = r#"{"content":"Plus is $10. citeturn580928search0\n\n| a |","tags":["xciteturn1search2"]}"#;
        let (_, calls) = run(vec![ChatEvent::ToolCallDelta { index: 0, id: Some("c1".into()), name: Some("doc_write".into()), args_delta: args.into() }]);
        assert_eq!(calls[0].input, json!({ "content": "Plus is $10.\n\n| a |", "tags": ["x"] }));
        assert_eq!(strip_provider_citations("plain"), "plain");
    }

    #[test]
    fn web_research_splits_text_and_cites_sources() {
        let (messages, _) = run(vec![
            ChatEvent::TextDelta { delta: "Let me look.".into() },
            ChatEvent::ServerToolCall { id: "s1".into(), name: "web_search".into(), input: json!({ "query": "rust" }) },
            ChatEvent::WebSources { call_id: "s1".into(), sources: vec![WebSource { url: "https://rust-lang.org".into(), title: None }] },
            ChatEvent::TextDelta { delta: "Rust is fast.".into() },
            ChatEvent::Citation { url: "https://rust-lang.org/a b".into(), title: Some("Say \"hi\"".into()), quote: Some("fast".into()) },
        ]);
        let parts = parts(&messages[0]);
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[1]["data"]["sources"][0]["url"], "https://rust-lang.org");
        assert_eq!(parts[2]["text"], "Rust is fast. [cite](https://rust-lang.org/a%20b \"Say 'hi'\")");
        assert_eq!(strip_citations(parts[2]["text"].as_str().unwrap()), "Rust is fast.");
    }

    #[test]
    fn notebook_citations_keep_the_quoted_words() {
        let (messages, _) = run(vec![
            ChatEvent::TextDelta { delta: "Habits loop.".into() },
            ChatEvent::Citation { url: "sushsrc:s1/7".into(), title: Some("Habits.pdf · p. 3".into()), quote: Some("cue (then) routine".into()) },
        ]);
        let text = parts(&messages[0])[0]["text"].as_str().unwrap().to_string();
        assert_eq!(text, "Habits loop. [cite](sushsrc:s1/7?q=cue%20%28then%29%20routine \"Habits.pdf · p. 3\")");
        assert_eq!(strip_citations(&text), "Habits loop.");
    }

    #[test]
    fn strip_citations_leaves_other_text_alone() {
        assert_eq!(strip_citations("a [cite](https://x.y) b [cite](u \"t\")."), "a b.");
        assert_eq!(strip_citations("see [cite]( broken"), "see [cite]( broken");
        assert_eq!(strip_citations("[link](https://x)"), "[link](https://x)");
    }

    #[test]
    fn to_core_starts_at_the_latest_compaction() {
        let messages = vec![
            json!({ "id": "u1", "role": "user", "parts": [{ "type": "text", "text": "old" }] }),
            json!({ "id": "s1", "role": "user", "metadata": { "compaction": {} }, "parts": [{ "type": "text", "text": "first summary" }] }),
            json!({ "id": "a1", "role": "assistant", "parts": [{ "type": "text", "text": "older reply" }] }),
            json!({ "id": "s2", "role": "user", "metadata": { "compaction": { "tokensBefore": 9 } }, "parts": [{ "type": "text", "text": "second summary" }] }),
            json!({ "id": "u2", "role": "user", "parts": [{ "type": "text", "text": "next" }] }),
        ];
        let core = to_core(&messages, &HashMap::new());
        assert_eq!(core.len(), 2);
        assert_eq!(core[0].role, Role::User);
        let Part::Text { text } = &core[0].parts[0] else { panic!("expected text") };
        assert!(text.contains("second summary") && !text.contains("first summary"));
        assert_eq!(core[1].parts, vec![Part::Text { text: "next".into() }]);
    }

    #[test]
    fn to_core_maps_parts_and_answers_open_calls() {
        let png = base64::engine::general_purpose::STANDARD.encode(b"png");
        let txt = base64::engine::general_purpose::STANDARD.encode(b"hello");
        let messages = vec![
            json!({ "id": "u1", "role": "user", "parts": [
                { "type": "file", "mediaType": "image/png", "url": format!("data:image/png;base64,{png}") },
                { "type": "file", "mediaType": "text/plain", "filename": "a.txt", "url": format!("data:text/plain;base64,{txt}") },
                { "type": "text", "text": "/review this" },
            ]}),
            json!({ "id": "a1", "role": "assistant", "parts": [
                { "type": "step-start" },
                { "type": "text", "text": "Sure [cite](https://x)" },
                { "type": "dynamic-tool", "toolName": "t", "toolCallId": "c1", "state": "output-error", "input": { "q": 1 }, "errorText": "boom" },
                { "type": "dynamic-tool", "toolName": "t", "toolCallId": "c2", "state": "input-available", "input": null },
            ]}),
            json!({ "id": "empty", "role": "assistant", "parts": [{ "type": "step-start" }] }),
        ];
        let expansions = HashMap::from([("u1".to_string(), "Skill instructions\n\nthis".to_string())]);
        let core = to_core(&messages, &expansions);
        assert_eq!(core.len(), 2);
        assert_eq!(
            core[0].parts,
            vec![
                Part::Image { media_type: "image/png".into(), data: png },
                Part::Text { text: "<file name=\"a.txt\">\nhello\n</file>".into() },
                Part::Text { text: "Skill instructions\n\nthis".into() },
            ]
        );
        assert_eq!(
            core[1].parts,
            vec![
                Part::Text { text: "Sure".into() },
                Part::ToolCall { id: "c1".into(), name: "t".into(), input: json!({ "q": 1 }) },
                Part::ToolResult { call_id: "c1".into(), output: json!("boom"), is_error: true },
                Part::ToolCall { id: "c2".into(), name: "t".into(), input: json!({}) },
                Part::ToolResult { call_id: "c2".into(), output: json!(UNANSWERED), is_error: true },
            ]
        );
    }

    #[test]
    fn a_card_only_field_stays_away_from_the_model() {
        let messages = vec![json!({ "id": "a", "role": "assistant", "parts": [
            { "type": "dynamic-tool", "toolName": "t", "toolCallId": "c1", "state": "output-available", "input": {}, "output": { "note": "n", "cardOnly": { "x": 1 } } },
        ]})];
        let core = to_core(&messages, &HashMap::new());
        assert!(core[0].parts.contains(&Part::ToolResult { call_id: "c1".into(), output: json!({ "note": "n" }), is_error: false }));
    }

    #[test]
    fn multi_step_replies_are_split_per_step() {
        let messages = vec![json!({ "id": "a", "role": "assistant", "parts": [
            { "type": "step-start" },
            { "type": "reasoning", "text": "look it up" },
            { "type": "dynamic-tool", "toolName": "search", "toolCallId": "c1", "state": "output-available", "input": {}, "output": "found" },
            { "type": "step-start" },
            { "type": "dynamic-tool", "toolName": "update", "toolCallId": "c2", "state": "output-available", "input": {}, "output": "ok" },
            { "type": "step-start" },
            { "type": "text", "text": "Done." },
        ]})];
        let core = to_core(&messages, &HashMap::new());
        let calls: Vec<Vec<&str>> = core
            .iter()
            .map(|m| {
                m.parts
                    .iter()
                    .filter_map(|p| match p {
                        Part::ToolCall { id, .. } => Some(id.as_str()),
                        Part::Text { .. } => Some("text"),
                        _ => None,
                    })
                    .collect()
            })
            .collect();
        assert_eq!(calls, vec![vec!["c1"], vec!["c2"], vec!["text"]]);
        assert!(core.iter().all(|m| m.role == Role::Assistant));
    }

    #[test]
    fn titles_come_from_the_first_user_line() {
        let long = "x".repeat(70);
        let messages = vec![json!({ "role": "user", "parts": [{ "type": "text", "text": format!("  {long}\nmore") }] })];
        assert_eq!(title_from(&messages).unwrap().chars().count(), 58);
        assert_eq!(title_from(&[json!({ "role": "user", "parts": [{ "type": "text", "text": "Hi there" }] })]).as_deref(), Some("Hi there"));
        assert_eq!(title_from(&[]), None);
    }

    #[test]
    fn usage_adds_up_across_steps() {
        let mut messages = assistant();
        for (input, output, cached) in [(10, 5, None), (20, 7, Some(8))] {
            let mut b = StepBuilder::new(0).after(messages[0].get("metadata"));
            b.handle(ChatEvent::Usage { input_tokens: Some(input), output_tokens: Some(output), cached_input_tokens: cached });
            for op in b.finish().0 {
                apply(&mut messages, &op);
            }
        }
        assert_eq!(
            messages[0]["metadata"],
            json!({ "inputTokens": 30, "contextTokens": 20, "outputTokens": 12, "cachedInputTokens": 8, "steps": 2 })
        );
    }

    #[test]
    fn long_context_steps_are_counted_apart() {
        let mut messages = assistant();
        for (input, output, cached) in [(150_000, 5, None), (200_000, 7, Some(100_000)), (210_000, 3, None)] {
            let mut b = StepBuilder::new(0).after(messages[0].get("metadata"));
            b.handle(ChatEvent::Usage { input_tokens: Some(input), output_tokens: Some(output), cached_input_tokens: cached });
            for op in b.finish().0 {
                apply(&mut messages, &op);
            }
        }
        assert_eq!(
            messages[0]["metadata"],
            json!({
                "inputTokens": 560_000, "contextTokens": 210_000, "outputTokens": 15, "cachedInputTokens": 100_000, "steps": 3,
                "longInputTokens": 410_000, "longOutputTokens": 10, "longCachedInputTokens": 100_000,
            })
        );
    }

    #[test]
    fn metadata_merges() {
        let mut messages = assistant();
        apply(&mut messages, &Op::SetMetadata { metadata: json!({ "model": "m" }) });
        apply(&mut messages, &Op::SetMetadata { metadata: json!({ "outputTokens": 3 }) });
        assert_eq!(messages[0]["metadata"], json!({ "model": "m", "outputTokens": 3 }));
    }
}
