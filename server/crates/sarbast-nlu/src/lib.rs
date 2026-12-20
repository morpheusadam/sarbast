//! `sb_assist` NLU: normalise, parse and resolve text into draft fields (spec AI-Assistant-and-MCP
//! sections 3-5). The parser is pure; [`plugin`] exposes the tools over the kernel.
#![allow(
    clippy::collapsible_if,
    clippy::collapsible_else_if,
    clippy::manual_range_contains,
    clippy::manual_pattern_char_comparison,
    clippy::type_complexity,
    clippy::should_implement_trait,
    clippy::needless_range_loop,
    clippy::drop_non_drop,
    clippy::unnecessary_unwrap,
    clippy::unnecessary_first_then_check,
    unused_assignments
)]
pub mod date;
pub mod fixtures;
pub mod lex;
pub mod norm;
pub mod num;
pub mod parse;
pub mod plugin;
pub mod resolve;
pub mod tools;

/// The plugin id; every capability of this crate starts with `sb_assist.`.
pub const ID: &str = "sb_assist";
/// Policy rules for the `sb_assist.*` capabilities, merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");
pub use plugin::{Plugin, register_tools};
