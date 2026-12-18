import {TokenTypeSet,TokenType as T,exp} from "../output/rustc_parse/src/parser/token_type.partial";
import {TokenKind as K} from "../output/rustc_ast/src/token.partial";

const types=TokenTypeSet.new();
if (!types.is_empty() || exp.OpenBrace.tok!==K.OpenBrace) throw Error("empty");
types.insert(exp.OpenBrace.token_type);
types.insert(exp.Fn.token_type);
types.insert(exp.Sym.token_type);
if (!types.contains(T.OpenBrace) || !types.contains(T.KwFn) || !types.contains(T.SymSym) || types.contains(T.Eq)) throw Error("insert");
types.clear();
console.log(exp.Fn.kw,exp.Sym.kw,exp.Sym.token_type,types.is_empty());
