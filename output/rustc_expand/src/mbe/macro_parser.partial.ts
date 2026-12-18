import { DelimSpan, Locs, loc, Variant, Token, TokenKind, Ident, Span, NonterminalKind, Vec, usize, tag, as_open_token_kind, as_close_token_kind } from "../../../../src/mbe";
import { KleeneOp, TokenTree } from "../mbe.partial";

export const MatcherLoc = {
    Token: loc<{ token: Token }>()("Token"),
    Sequence: loc<{ op: KleeneOp, num_metavar_decls: usize, idx_first_after: usize, next_metavar: usize, seq_depth: usize }>()("Sequence"),
    SequenceKleeneOpNoSep: loc<{ op: KleeneOp, idx_first: usize }>()("SequenceKleeneOpNoSep"),
    SequenceSep: loc<{ separator: Token }>()("SequenceSep"),
    SequenceKleeneOpAfterSep: loc<{ idx_first: usize }>()("SequenceKleeneOpAfterSep"),
    MetaVarDecl: loc<{ span: Span, bind: Ident, kind: NonterminalKind, next_metavar: usize, seq_depth: usize }>()("MetaVarDecl"),
    Eof: loc<null>()("Eof")(null),
};
export type MatcherLoc = Variant<typeof MatcherLoc>;

export function compute_locs(matcher: Vec<TokenTree>): Locs<MatcherLoc> {
    function inner(tts: Vec<TokenTree>, locs: Locs<MatcherLoc>, next_metavar: usize, seq_depth: usize) {
        for (let tt of tts) {
            switch (tt.tag) {
                case "Token": {
                    let token = tt.token;
                    if (tag(token.kind) !== TokenKind.DocComment) {
                        locs.push(MatcherLoc.Token({ token: token }));
                    }
                    break;
                }
                case "Delimited": {
                    let span = tt.dspan;
                    let delimited = tt.delimited;
                    if (!(span instanceof DelimSpan) || typeof delimited.delim !== "number") throw Error();
                    let open_token = Token.new(as_open_token_kind(delimited.delim), span.open);
                    let close_token = Token.new(as_close_token_kind(delimited.delim), span.close);
                    locs.push(MatcherLoc.Token({ token: open_token }));
                    next_metavar = inner(delimited.tts, locs, next_metavar, seq_depth);
                    locs.push(MatcherLoc.Token({ token: close_token }));
                    break;
                }
                case "Sequence": {
                    let seq = tt.seq;
                    let dummy: MatcherLoc = MatcherLoc.Eof;
                    locs.push(dummy);
                    let next_metavar_orig = next_metavar;
                    let op = seq.kleene.op;
                    let idx_first = locs.len();
                    let idx_seq = idx_first - 1;
                    next_metavar = inner(seq.tts, locs, next_metavar, seq_depth + 1);
                    let separator = seq.separator;
                    if (separator !== null) {
                        locs.push(MatcherLoc.SequenceSep({ separator }));
                        locs.push(MatcherLoc.SequenceKleeneOpAfterSep({ idx_first }));
                    } else {
                        locs.push(MatcherLoc.SequenceKleeneOpNoSep({ op, idx_first }));
                    }
                    locs.set(idx_seq, MatcherLoc.Sequence({ op, num_metavar_decls: seq.num_captures, idx_first_after: locs.len(), next_metavar: next_metavar_orig, seq_depth }));
                    break;
                }
                case "MetaVarDecl": {
                    let {span, name: bind, kind} = tt.decl;
                    locs.push(MatcherLoc.MetaVarDecl({ span, bind, kind, next_metavar: next_metavar, seq_depth }));
                    next_metavar += 1;
                    break;
                }
                default: throw SyntaxError("invalid matcher");
            }
        }
        return next_metavar;
    }
    let locs: Locs<MatcherLoc> = new Locs();
    let next_metavar = 0;
    inner(matcher, locs, next_metavar, 0);
    locs.push(MatcherLoc.Eof);
    return locs;
}

export function count_metavar_decls(matcher: Vec<TokenTree>): usize {
    let sum = 0;
    for (let tt of matcher) {
        switch (tt.tag) {
            case "MetaVarDecl": sum += 1; break;
            case "Sequence": sum += tt.seq.num_captures; break;
            case "Delimited": sum += count_metavar_decls(tt.delimited.tts); break;
            case "Token": sum += 0; break;
            default: throw SyntaxError("invalid matcher");
        }
    }
    return sum;
}
