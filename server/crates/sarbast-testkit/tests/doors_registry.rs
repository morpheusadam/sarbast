//! Registry guard (AI-Assistant-and-MCP spec section 8, control 3): no Post or Admin action is
//! reachable through the Mcp or Ai doors. The only AI write path is Draft tier.
//!
//! The kernel snapshot may still list Post/Admin caps for the Mcp door (they serve Sotun's own
//! operator flows); the Sarbast MCP server caps its tier at Draft, so the guarantee is checked at
//! the door: what `tools/list` shows and what `tools/call` will run.

use sarbast_testkit::harness;
use serde_json::{Value, json};
use sotun_kernel::Tier;
use sotun_mcp::Caller;
use sotun_types::{Door, Principal};

fn admin_caller(h: &sarbast_testkit::Harness) -> Caller {
    Caller::new(Principal {
        user_id: Some(h.admin.user_id),
        tenant_id: Some(h.admin.tenant_id),
        roles: h.admin.roles.clone(),
        operator: false,
        ..Principal::default()
    })
}

async fn rpc(h: &sarbast_testkit::Harness, method: &str, params: Value) -> Value {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
    h.state
        .mcp
        .handle_bytes(&admin_caller(h), body.to_string().as_bytes())
        .await
        .expect("a response")
}

fn tool_name(id: &str) -> String {
    id.replace('.', "__")
}

#[tokio::test]
async fn ai_door_has_no_post_or_admin_capability() {
    let Some(h) = harness!() else { return };
    let bad: Vec<String> = h
        .kernel
        .capabilities_snapshot(Door::Ai)
        .into_iter()
        .filter(|c| matches!(c.tier, Tier::Post | Tier::Admin))
        .map(|c| format!("{} ({:?})", c.id, c.tier))
        .collect();
    assert!(bad.is_empty(), "Post/Admin on the Ai door: {bad:#?}");
}

#[tokio::test]
async fn mcp_tools_list_has_no_post_or_admin_tool() {
    let Some(h) = harness!() else { return };
    let blocked: Vec<_> = h
        .kernel
        .capabilities_snapshot(Door::Mcp)
        .into_iter()
        .filter(|c| matches!(c.tier, Tier::Post | Tier::Admin))
        .collect();
    let mut shown = vec![];
    let mut cursor = Value::Null;
    loop {
        let r = rpc(&h, "tools/list", json!({ "cursor": cursor })).await;
        for t in r["result"]["tools"].as_array().expect("tools") {
            shown.push(t["name"].as_str().expect("name").to_string());
        }
        match r["result"]["nextCursor"].as_str() {
            Some(c) => cursor = json!(c),
            None => break,
        }
    }
    assert!(!shown.is_empty(), "the Mcp door lists no tools at all");
    let leaked: Vec<String> = blocked
        .iter()
        .map(|c| tool_name(&c.id))
        .filter(|n| shown.contains(n))
        .collect();
    assert!(
        leaked.is_empty(),
        "Post/Admin tools listed on Mcp: {leaked:#?}"
    );
}

#[tokio::test]
async fn mcp_tools_call_refuses_post_and_admin_tools() {
    let Some(h) = harness!() else { return };
    let blocked: Vec<_> = h
        .kernel
        .capabilities_snapshot(Door::Mcp)
        .into_iter()
        .filter(|c| matches!(c.tier, Tier::Post | Tier::Admin))
        .collect();
    for c in blocked {
        let r = rpc(
            &h,
            "tools/call",
            json!({ "name": tool_name(&c.id), "arguments": {} }),
        )
        .await;
        assert!(r["error"].is_object(), "{} ran through Mcp: {r}", c.id);
    }
}
