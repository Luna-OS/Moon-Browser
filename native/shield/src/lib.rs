//! Luma Shield: Brave's adblock-rust engine as a Node-API module for
//! Luma's main process (src/main/adblock.ts).
//!
//! The filter lists are parsed once (in a utility process) into an engine,
//! which is serialized into the profile; later starts load it from there.
//! Redirect resources and scriptlets come from uBlock Origin (in the format
//! the Ghostery mirror publishes them) and are converted to adblock-rust's
//! own resource format by `convert_resources`.

use std::collections::HashSet;

use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::resources::{MimeType, PermissionMask, Resource, ResourceType};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde::Deserialize;

/// The permission a list needs for uBlock Origin's "trusted" scriptlets
/// (`trusted-set-cookie` and the like): only uBlock Origin's own lists and
/// Luma's fixes get it, as in uBlock Origin.
const TRUSTED: PermissionMask = PermissionMask::from_bits(0b1);

#[napi(object)]
pub struct FilterList {
  pub text: String,
  /// Whether the list may use trusted scriptlets.
  pub trusted: bool,
}

#[napi(object)]
pub struct Match {
  /// Block (or redirect) the request.
  pub block: bool,
  /// A data: URL to load instead (from a `$redirect` rule).
  pub redirect: Option<String>,
  /// The rule that matched, as written in its list.
  pub rule: Option<String>,
  /// The exception rule that let the request through.
  pub exception: Option<String>,
  pub important: bool,
}

#[napi(object)]
pub struct Cosmetics {
  /// CSS selectors to hide on this page.
  pub hide_selectors: Vec<String>,
  /// Class and id selectors exempt from the generic rules: hand them back
  /// to `hiddenSelectors`.
  pub exceptions: Vec<String>,
  /// The scriptlets for this page, one script.
  pub script: String,
  /// The page asked for no generic hiding rules (`$generichide`).
  pub generichide: bool,
}

#[napi]
pub struct Engine {
  inner: adblock::Engine,
}

#[napi]
impl Engine {
  /// Parses filter lists into a new engine. Takes a moment for the full
  /// lists: call it off the main thread.
  #[napi(factory)]
  pub fn parse(lists: Vec<FilterList>) -> Self {
    // Debug info keeps each rule's text: Luma shows it on the page it shows
    // instead of a blocked site.
    let mut set = FilterSet::new(true);
    for list in lists {
      let permissions = if list.trusted {
        TRUSTED
      } else {
        PermissionMask::default()
      };
      set.add_filter_list(
        list.text,
        ParseOptions {
          permissions,
          ..ParseOptions::default()
        },
      );
    }
    Engine {
      inner: adblock::Engine::new_with_filter_set(set),
    }
  }

  /// An engine from `serialize`'s output (of the same module version).
  #[napi(factory)]
  pub fn deserialize(data: Buffer) -> Result<Self> {
    let mut inner = adblock::Engine::new_with_list_text("");
    inner
      .deserialize(&data)
      .map_err(|e| Error::from_reason(format!("cached filter engine unusable: {e:?}")))?;
    Ok(Engine { inner })
  }

  #[napi]
  pub fn serialize(&self) -> Buffer {
    self.inner.serialize().into()
  }

  /// Redirect resources and scriptlets, in the format `convertResources`
  /// returns. They are not part of the serialized engine.
  #[napi]
  pub fn use_resources(&mut self, json: String) -> Result<u32> {
    let resources: Vec<Resource> =
      serde_json::from_str(&json).map_err(|e| Error::from_reason(format!("resources: {e}")))?;
    let count = resources.len() as u32;
    self.inner.use_resources(resources);
    Ok(count)
  }

  /// The decision for one request. `request_type` is Electron's resource
  /// type (`mainFrame`, `script`, `xhr`, …).
  #[napi]
  pub fn check(&self, url: String, source_url: String, request_type: String) -> Match {
    let Ok(request) = Request::new(&url, &source_url, cpt(&request_type), "get") else {
      return Match {
        block: false,
        redirect: None,
        rule: None,
        exception: None,
        important: false,
      };
    };
    let result = self.inner.check_network_request(&request);
    let block = result.should_block();
    Match {
      block,
      redirect: if block { result.redirect } else { None },
      rule: result.filter.and_then(|f| f.raw_line),
      exception: result.exception.and_then(|f| f.raw_line),
      important: result.important,
    }
  }

  /// Extra Content-Security-Policy directives for a document, if any rule adds some.
  #[napi]
  pub fn csp(&self, url: String, source_url: String, request_type: String) -> Option<String> {
    let request = Request::new(&url, &source_url, cpt(&request_type), "get").ok()?;
    self.inner.get_csp_directives(&request)
  }

  /// Element hiding rules and scriptlets for a page.
  #[napi]
  pub fn cosmetics(&self, url: String) -> Cosmetics {
    let r = self.inner.url_cosmetic_resources(&url);
    Cosmetics {
      hide_selectors: r.hide_selectors.into_iter().collect(),
      exceptions: r.exceptions.into_iter().collect(),
      script: r.injected_script,
      generichide: r.generichide,
    }
  }

  /// Selectors of generic hiding rules for classes and ids found in a page.
  #[napi]
  pub fn hidden_selectors(
    &self,
    classes: Vec<String>,
    ids: Vec<String>,
    exceptions: Vec<String>,
  ) -> Vec<String> {
    let exceptions: HashSet<String> = exceptions.into_iter().collect();
    self
      .inner
      .hidden_class_id_selectors(classes, ids, &exceptions)
  }
}

/// Electron's resource types in the names adblock-rust knows.
fn cpt(electron_type: &str) -> &str {
  match electron_type {
    "mainFrame" => "main_frame",
    "subFrame" => "sub_frame",
    "cspReport" => "csp_report",
    "webSocket" => "websocket",
    "xhr" => "xmlhttprequest",
    other => other,
  }
}

#[derive(Deserialize)]
struct UboResources {
  #[serde(default)]
  scriptlets: Vec<UboScriptlet>,
  #[serde(default)]
  redirects: Vec<UboRedirect>,
}

#[derive(Deserialize)]
struct UboScriptlet {
  name: String,
  #[serde(default)]
  aliases: Vec<String>,
  body: String,
  #[serde(default)]
  dependencies: Vec<String>,
  #[serde(default, rename = "requiresTrust")]
  requires_trust: bool,
}

#[derive(Deserialize)]
struct UboRedirect {
  name: String,
  #[serde(default)]
  aliases: Vec<String>,
  body: String,
  #[serde(rename = "contentType")]
  content_type: String,
}

/// uBlock Origin's resources (as the Ghostery adblocker's mirror publishes
/// them: `{ scriptlets, redirects }`) in adblock-rust's resource format.
#[napi]
pub fn convert_resources(ubo_json: String) -> Result<String> {
  let ubo: UboResources =
    serde_json::from_str(&ubo_json).map_err(|e| Error::from_reason(format!("resources: {e}")))?;
  let mut out: Vec<Resource> = Vec::with_capacity(ubo.scriptlets.len() + ubo.redirects.len());
  for s in ubo.scriptlets {
    // Helpers other scriptlets depend on ("safe-self.fn") are functions only.
    let mime = if s.name.ends_with(".fn") {
      MimeType::FnJavascript
    } else {
      MimeType::ApplicationJavascript
    };
    out.push(Resource {
      name: s.name,
      aliases: s.aliases,
      kind: ResourceType::Mime(mime),
      content: BASE64.encode(s.body),
      dependencies: s.dependencies,
      permission: if s.requires_trust {
        TRUSTED
      } else {
        PermissionMask::default()
      },
    });
  }
  for r in ubo.redirects {
    let mut parts = r.content_type.split(';');
    let mime = parts.next().unwrap_or("").trim().to_string();
    let base64 = parts.any(|p| p.trim() == "base64");
    let content = if base64 {
      r.body
    } else {
      BASE64.encode(r.body)
    };
    out.push(Resource {
      name: r.name,
      aliases: r.aliases,
      kind: ResourceType::Mime(MimeType::from(std::borrow::Cow::Owned(mime))),
      content,
      dependencies: vec![],
      permission: PermissionMask::default(),
    });
  }
  serde_json::to_string(&out).map_err(|e| Error::from_reason(e.to_string()))
}
