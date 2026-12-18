export * as ast from "./builtin-ast";
export type {ExtCtxt,Span,Box,bool} from "./format";
export {Ok,type Result,type Symbol} from "./literal";
export type str=string;
export type Diag=SyntaxError;
export type ErrorGuaranteed=SyntaxError;
export type ExpandResult<T,R>=T;
export const ExpandResult={Ready<T>(value:T){return value;}};
