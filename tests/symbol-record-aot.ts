import { parse_lint_no_tool, parse_lint_with_tool, parse_lint_multiple_path, test_hexagon_register_span_patterns } from "../output/rustc_lint/src/tests";
import { LintName } from "../output/rustc_lint_defs/src/lint_name.LintName.from_str";
import { is_hexagon_register_span } from "../output/rustc_lint/src/builtin.is_hexagon_register_span";
import { create_default_session_globals_then } from "../output/rustc_span/src/lib.session-scope";

parse_lint_no_tool();
parse_lint_with_tool();
parse_lint_multiple_path();
test_hexagon_register_span_patterns();
{
  using session=create_default_session_globals_then();
  const lint=LintName.from_str("工具🦀::名字::𠮷");
  console.log(lint.tool,lint.name);
}
console.log(is_hexagon_register_span("r23:12.🦀"),is_hexagon_register_span("r🦀:3"));
