export {hir,LangItem as LanguageItem,type Span,type bool} from "./lowering";
export {LoweringContext as Base} from "../output/rustc_ast_lowering/src/expr.partial";
export {type FormatArgs,FormatArgsPiece} from "../output/rustc_ast/src/format.partial";
export {String} from "./literal";
export const Symbol={intern(s:string){return s;}};
export const Cow={Borrowed<T>(value:T){return value;}};
export const DesugaringKind={
  FormatLiteral(value:{is_source_literal_for_diagnostics_only:boolean}){
    return {tag:"FormatLiteral" as const,is_source_literal_for_diagnostics_only:value.is_source_literal_for_diagnostics_only};
  }
};
export {as_str} from "./format";
// Local macro expansion currently grants no unstable features.
export function outer_expn_data(_span:import("./parse-compat").Span){
  return {allow_internal_unstable:null};
}
export {FormatTrait,FormatAlignment,FormatSign,FormatDebugHex,type FormatCount} from "../output/rustc_ast/src/format.partial";
export {ByteSymbol,FxIndexMap,unwrap_or,usize,as_bytes,floor_char_boundary,Vec} from "./format-bytes";
export {None,type u16} from "./compat";
