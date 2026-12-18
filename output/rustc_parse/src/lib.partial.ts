import { Arc, FileName, Result } from "../../../src/source";
import { TokenKind as token } from "../../rustc_ast/src/token.partial";
import { TokenStream } from "../../rustc_ast/src/tokenstream.partial";
import { ParseSess, Span, Option, None, Ok } from "../../../src/parse-compat";
import { SourceFile } from "../../rustc_span/src/lib.partial";
import { Parser } from "./parser/item.partial";
import { StripTokens } from "./lexer/mod.partial";
import { Lexer as lexer } from "./lexer/tokentrees.partial";
type Diag = SyntaxError;
type Vec<T> = T[];

export const MACRO_ARGUMENTS: Option<string> = "macro arguments";

export function new_parser_from_source_str(psess: ParseSess, name: FileName, source: string, strip_tokens: StripTokens): Result<Parser, Vec<Diag>> {
    let source_file = psess.source_map().new_source_file(name, source);
    return new_parser_from_source_file(psess, source_file, strip_tokens);
}

export async function new_parser_from_file(psess: ParseSess, path: string, strip_tokens: StripTokens, sp: Option<Span>): Promise<Result<Parser, Vec<Diag>>> {
    let sm = psess.source_map();
    let source_file = await sm.load_file(path);
    return new_parser_from_source_file(psess, source_file, strip_tokens);
}

function new_parser_from_source_file(psess: ParseSess, source_file: Arc<SourceFile>, strip_tokens: StripTokens): Result<Parser, Vec<Diag>> {
    let end_pos = source_file.end_position();
    let stream = source_file_to_stream(psess, source_file, None, strip_tokens);
    let parser = Parser.new(psess, stream, None);
    if (parser.token.kind === token.Eof) {
        parser.token.span = Span.with_root_ctxt(end_pos, end_pos);
    }
    return Ok(parser);
}

export function source_str_to_stream(psess: ParseSess, name: FileName, source: string, override_span: Option<Span>): Result<TokenStream, Vec<Diag>> {
    let source_file = psess.source_map().new_source_file(name, source);
    return source_file_to_stream(psess, source_file, override_span, StripTokens.Shebang);
}

function source_file_to_stream(psess: ParseSess, source_file: Arc<SourceFile>, override_span: Option<Span>, strip_tokens: StripTokens): Result<TokenStream, Vec<Diag>> {
    let src = source_file.src;
    return lexer.lex_token_trees(psess, src, source_file.start_pos, override_span, strip_tokens);
}
