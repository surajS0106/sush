//! Docs written in reply text, for models whose tool calls don't stream.
//!
//! xAI sends a tool call whole once it's done (<https://docs.x.ai/docs/guides/function-calling>),
//! so a paper written through `doc_write` would show nothing for minutes. Its reply
//! text does stream, so Grok is told (`DOC_AS_TEXT` in the UI's `lib/docs.ts`) to
//! write a doc's content in its reply between `<doc id="…" title="…">` and `</doc>`.
//! This filter turns that into a `doc_write` call streaming in, so everything after
//! it (the panel filling in, the stored doc, the thread's history) is the same as
//! for a model that streams its tool calls.

use futures::StreamExt;
use serde_json::json;

use crate::provider::EventStream;
use crate::{ChatEvent, ProviderError};

const OPEN: &str = "<doc ";
const CLOSE: &str = "</doc>";
/// Clear of the indexes a provider gives its own tool calls.
const FIRST_INDEX: u32 = 10_000;
/// An opening tag that hasn't ended by now isn't one.
const MAX_TAG: usize = 600;

/// Whether a model writes its docs in text (keep in step with `docsAsText` in `lib/docs.ts`).
pub(crate) fn applies(model: &str) -> bool {
    let id = model.to_ascii_lowercase();
    id.starts_with("grok-") || id.contains("/grok-")
}

enum State {
    Text,
    /// Inside `<doc …`, waiting for its `>`.
    Tag,
    /// Writing the content of the call at this index.
    Doc { index: u32, started: bool },
}

pub(crate) struct DocText {
    state: State,
    /// Text held back: a possible start of a tag, or the tag itself.
    held: String,
    calls: u32,
    /// Makes call ids unique across a thread's steps.
    stamp: u128,
}

impl DocText {
    pub(crate) fn new() -> Self {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_micros());
        Self { state: State::Text, held: String::new(), calls: 0, stamp }
    }

    pub(crate) fn push(&mut self, event: ChatEvent) -> Vec<ChatEvent> {
        match event {
            ChatEvent::TextDelta { delta } => {
                self.held.push_str(&delta);
                let mut out = Vec::new();
                self.drain(&mut out, false);
                out
            }
            ChatEvent::Finish { .. } => {
                let mut out = self.finish();
                out.push(event);
                out
            }
            // A search citation inside the doc becomes a link in it, not a marker in the chat.
            ChatEvent::Citation { url, title, .. } if matches!(self.state, State::Doc { started: true, .. }) => {
                let State::Doc { index, .. } = self.state else { unreachable!() };
                let label = title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "source".into()).replace(['[', ']'], "");
                vec![args(index, escape(&format!(" [{label}]({})", url.replace(' ', "%20").replace(')', "%29"))))]
            }
            other => {
                // Anything else ends a held fragment of text: it was only text.
                let mut out = Vec::new();
                if matches!(self.state, State::Text | State::Tag) {
                    self.state = State::Text;
                    self.drain(&mut out, true);
                }
                out.push(other);
                out
            }
        }
    }

    /// The end of the reply: release held text and close a doc the model left open.
    pub(crate) fn finish(&mut self) -> Vec<ChatEvent> {
        let mut out = Vec::new();
        if matches!(self.state, State::Tag) {
            self.state = State::Text;
        }
        self.drain(&mut out, true);
        match self.state {
            State::Doc { index, .. } => out.push(args(index, "\"}".into())),
            // A tag that never ended was text.
            State::Tag => text(&mut out, std::mem::take(&mut self.held)),
            State::Text => {}
        }
        self.state = State::Text;
        out
    }

    fn drain(&mut self, out: &mut Vec<ChatEvent>, all: bool) {
        loop {
            match self.state {
                State::Text => {
                    if let Some(at) = self.held.find(OPEN) {
                        text(out, self.held[..at].to_string());
                        self.held.drain(..at);
                        self.state = State::Tag;
                        continue;
                    }
                    let keep = if all { 0 } else { partial_suffix(&self.held, OPEN) };
                    let end = self.held.len() - keep;
                    text(out, self.held[..end].to_string());
                    self.held.drain(..end);
                    return;
                }
                State::Tag => {
                    let Some(end) = self.held.find('>') else {
                        if self.held.len() > MAX_TAG {
                            self.state = State::Text;
                            text(out, std::mem::take(&mut self.held));
                        }
                        return;
                    };
                    let tag = self.held[..end].to_string();
                    let (Some(id), title) = (attr(&tag, "id"), attr(&tag, "title")) else {
                        // Not a doc tag after all: it's text.
                        let tag: String = self.held.drain(..=end).collect();
                        text(out, tag);
                        self.state = State::Text;
                        continue;
                    };
                    self.held.drain(..=end);
                    let index = FIRST_INDEX + self.calls;
                    self.calls += 1;
                    // `<doc id="…" append>` adds to the end of an existing doc: a `doc_edit` with `append`.
                    let (name, head, field) = if has_flag(&tag, "append") {
                        (crate::docs::DOC_EDIT, json!({ "id": id }), "append")
                    } else {
                        (crate::docs::DOC_WRITE, json!({ "id": id, "title": title.unwrap_or_else(|| "Untitled".into()) }), "content")
                    };
                    let head = head.to_string();
                    // The object stays open for the text: `{"id":…,"title":…,"content":"`.
                    let head = format!("{},\"{field}\":\"", &head[..head.len() - 1]);
                    out.push(ChatEvent::ToolCallDelta {
                        index,
                        id: Some(format!("doc-{:x}-{index}", self.stamp)),
                        name: Some(name.into()),
                        args_delta: head,
                    });
                    self.state = State::Doc { index, started: false };
                }
                State::Doc { index, started } => {
                    // The newline after the opening tag isn't content.
                    if !started {
                        if self.held.is_empty() && !all {
                            return;
                        }
                        if self.held.starts_with('\n') {
                            self.held.drain(..1);
                        } else if self.held.starts_with("\r\n") {
                            self.held.drain(..2);
                        }
                        self.state = State::Doc { index, started: true };
                    }
                    if let Some(at) = self.held.find(CLOSE) {
                        let content = self.held[..at].trim_end_matches(['\n', '\r']).to_string();
                        self.held.drain(..at + CLOSE.len());
                        if !content.is_empty() {
                            out.push(args(index, escape(&content)));
                        }
                        out.push(args(index, "\"}".into()));
                        // The newline after the closing tag isn't text either.
                        if self.held.starts_with('\n') {
                            self.held.drain(..1);
                        }
                        self.state = State::Text;
                        continue;
                    }
                    // Held back: a possible start of `</doc>`, and trailing newlines that may come before it.
                    let keep = if all { 0 } else { partial_suffix(&self.held, CLOSE) };
                    let mut end = self.held.len() - keep;
                    if !all {
                        end = self.held[..end].trim_end_matches(['\n', '\r']).len();
                    }
                    if end > 0 {
                        out.push(args(index, escape(&self.held[..end])));
                        self.held.drain(..end);
                    }
                    return;
                }
            }
        }
    }
}

fn text(out: &mut Vec<ChatEvent>, delta: String) {
    if !delta.is_empty() {
        out.push(ChatEvent::TextDelta { delta });
    }
}

fn args(index: u32, args_delta: String) -> ChatEvent {
    ChatEvent::ToolCallDelta { index, id: None, name: None, args_delta }
}

/// `s` as the inside of a JSON string.
fn escape(s: &str) -> String {
    let quoted = serde_json::to_string(s).expect("a string serializes");
    quoted[1..quoted.len() - 1].to_string()
}

/// How many bytes at the end of `s` could begin `tag`.
fn partial_suffix(s: &str, tag: &str) -> usize {
    (1..tag.len().min(s.len() + 1)).rev().find(|&n| s.is_char_boundary(s.len() - n) && tag.starts_with(&s[s.len() - n..])).unwrap_or(0)
}

/// Whether a tag has a bare attribute, `<doc id="x" append>`, outside its quoted values.
fn has_flag(tag: &str, flag: &str) -> bool {
    tag.split('"').step_by(2).flat_map(|outside| outside.split(|c: char| c.is_whitespace() || c == '/')).any(|w| w == flag)
}

/// An attribute's value in a tag, `name="value"`.
fn attr(tag: &str, name: &str) -> Option<String> {
    let start = tag.find(&format!("{name}=\""))? + name.len() + 2;
    // `id=` mustn't match inside another attribute's name, e.g. `docid=`.
    if start > name.len() + 2 && tag[..start - name.len() - 2].chars().last().is_some_and(|c| c.is_alphanumeric()) {
        return None;
    }
    let len = tag[start..].find('"')?;
    let value = tag[start..start + len].replace("&quot;", "\"").replace("&amp;", "&");
    Some(value.trim().to_string()).filter(|v| !v.is_empty())
}

/// The stream with docs written in text turned into `doc_write` calls.
pub(crate) fn wrap(inner: EventStream) -> EventStream {
    let stream = futures::stream::unfold((inner, DocText::new(), false), |(mut inner, mut filter, done)| async move {
        if done {
            return None;
        }
        Some(match inner.next().await {
            Some(Ok(event)) => (filter.push(event).into_iter().map(Ok).collect::<Vec<_>>(), (inner, filter, false)),
            Some(Err(e)) => (vec![Err::<ChatEvent, ProviderError>(e)], (inner, filter, false)),
            None => (filter.finish().into_iter().map(Ok).collect(), (inner, filter, true)),
        })
    });
    Box::pin(stream.flat_map(futures::stream::iter))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::FinishReason;

    fn run(chunks: &[&str]) -> (String, String) {
        let mut f = DocText::new();
        let mut events = Vec::new();
        for c in chunks {
            events.extend(f.push(ChatEvent::TextDelta { delta: (*c).into() }));
        }
        events.extend(f.push(ChatEvent::Finish { reason: FinishReason::Stop }));
        let (mut text, mut args) = (String::new(), String::new());
        for e in events {
            match e {
                ChatEvent::TextDelta { delta } => text.push_str(&delta),
                ChatEvent::ToolCallDelta { name, args_delta, .. } => {
                    if let Some(n) = name {
                        assert_eq!(n, "doc_write");
                    }
                    args.push_str(&args_delta);
                }
                _ => {}
            }
        }
        (text, args)
    }

    #[test]
    fn a_doc_in_text_becomes_a_streaming_doc_write() {
        let (text, args) = run(&["Here it is.\n<d", "oc id=\"the-cross\" title=\"The Cross &amp; the Rose\">\nFirst \"para\".\n\nSecond", " para.\n</d", "oc>\nDone."]);
        assert_eq!(text, "Here it is.\nDone.");
        let v: serde_json::Value = serde_json::from_str(&args).unwrap();
        assert_eq!(v["id"], "the-cross");
        assert_eq!(v["title"], "The Cross & the Rose");
        assert_eq!(v["content"], "First \"para\".\n\nSecond para.");
    }

    #[test]
    fn an_append_tag_becomes_a_doc_edit() {
        let mut f = DocText::new();
        let out = f.push(ChatEvent::TextDelta { delta: "<doc id=\"d\" append>\n## References\n\n- One\n</doc>".into() });
        let name = out.iter().find_map(|e| match e {
            ChatEvent::ToolCallDelta { name: Some(n), .. } => Some(n.clone()),
            _ => None,
        });
        assert_eq!(name.as_deref(), Some("doc_edit"));
        let args: String = out.iter().filter_map(|e| if let ChatEvent::ToolCallDelta { args_delta, .. } = e { Some(args_delta.as_str()) } else { None }).collect();
        assert_eq!(serde_json::from_str::<serde_json::Value>(&args).unwrap(), json!({ "id": "d", "append": "## References\n\n- One" }));
        // "append" inside a title is just words.
        assert!(!has_flag(r#"<doc id="d" title="How to append""#, "append"));
    }

    #[test]
    fn content_streams_before_the_doc_ends() {
        let mut f = DocText::new();
        f.push(ChatEvent::TextDelta { delta: "<doc id=\"d\" title=\"T\">\n".into() });
        let out = f.push(ChatEvent::TextDelta { delta: "Some words of the doc\n".into() });
        assert!(matches!(&out[..], [ChatEvent::ToolCallDelta { args_delta, .. }] if args_delta == "Some words of the doc"));
    }

    #[test]
    fn an_unclosed_doc_is_closed_and_other_text_is_left_alone() {
        let (_, args) = run(&["<doc id=\"d\" title=\"T\">Cut off"]);
        assert_eq!(serde_json::from_str::<serde_json::Value>(&args).unwrap()["content"], "Cut off");
        let (text, args) = run(&["a < b, and <docs> or <doc class=\"x\"> stay"]);
        assert_eq!(text, "a < b, and <docs> or <doc class=\"x\"> stay");
        assert!(args.is_empty());
        assert!(applies("grok-4.7") && applies("x-ai/grok-4.7") && !applies("gpt-6"));
    }
}
