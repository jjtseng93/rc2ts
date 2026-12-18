// Partial translation by rc2ts. String input, no delimiter recovery.
import * as token from "../../../rustc_ast/src/token.partial";
import type { DelimiterValue as Delimiter, Token } from "../../../rustc_ast/src/token.partial";
import { DelimSpacing, DelimSpan, Spacing, TokenStream, TokenTree } from "../../../rustc_ast/src/tokenstream.partial";
import { Lexer as Base } from "./mod.partial";
import { Vec, debug_assert, type Span, Ok, Err, Diag } from "../../../../src/stream";

export class Lexer extends Base {
    token!: Token;
    diag_info = { open_delimiters: [] as [Delimiter, Span][] };

    lex_token_trees(is_delimited: boolean): { open_spacing: Spacing, tts: TokenStream } {
        let self = this;
        let open_spacing = self.bump_minimal();
        let buf = Vec.new<TokenTree>();
        for (;;) {
            let delim = token.open_delim(self.token.kind);
            if (delim !== null) {
                debug_assert(typeof delim === "number");
                buf.push(self.lex_token_tree_open_delim(delim));
            } else if ((delim = token.close_delim(self.token.kind)) !== null) {
                debug_assert(typeof delim === "number");
                return is_delimited ? Ok({ open_spacing, tts: TokenStream.new(buf) }) : Err(Diag.close_delim_err(delim));
            } else if (self.token.kind === token.TokenKind.Eof) {
                return is_delimited ? Err(Diag.eof_err()) : Ok({ open_spacing, tts: TokenStream.new(buf) });
            } else {
                let { this_tok, this_spacing } = self.bump();
                buf.push(TokenTree.Token(this_tok, this_spacing));
            }
        }
    }

    lex_token_tree_open_delim(open_delim: Delimiter): TokenTree {
        let self = this;
        let pre_span = self.token.span;
        self.diag_info.open_delimiters.push([open_delim, self.token.span]);
        let { open_spacing, tts } = self.lex_token_trees(true);
        let delim_span = DelimSpan.from_pair(pre_span, self.token.span);
        let close_spacing: Spacing;
        let close_delim = token.close_delim(self.token.kind);
        if (close_delim !== null && Object.is(close_delim, open_delim)) {
            self.diag_info.open_delimiters.pop();
            close_spacing = self.bump_minimal();
        } else return Err(Diag.mismatch());
        let spacing = DelimSpacing.new(open_spacing, close_spacing);
        return Ok(TokenTree.Delimited(delim_span, spacing, open_delim, tts));
    }

    bump(): { this_tok: Token, this_spacing: Spacing } {
        let self = this;
        let this_spacing: Spacing, next_tok: Token;
        for (;;) {
            let { tok: next, space: is_next_tok_preceded_by_whitespace } = self.next_token_from_cursor();
            next_tok = next;
            if (is_next_tok_preceded_by_whitespace) {
                this_spacing = Spacing.Alone;
                break;
            } else {
                let glued = token.glue(self.token, next_tok);
                if (glued !== null) {
                    self.token = glued;
                    continue;
                }
                this_spacing = self.calculate_spacing(next_tok);
            }
            break;
        }
        let this_tok = self.token;
        self.token = next_tok;
        return { this_tok, this_spacing };
    }

    bump_minimal(): Spacing {
        let self = this;
        let { tok: next_tok, space: is_next_tok_preceded_by_whitespace } = self.next_token_from_cursor();
        let this_spacing = is_next_tok_preceded_by_whitespace ? Spacing.Alone : self.calculate_spacing(next_tok);
        self.token = next_tok;
        return this_spacing;
    }

    calculate_spacing(next_tok: Token): Spacing {
        if (token.is_punct(next_tok)) {
            return Spacing.Joint;
        } else if (next_tok.kind === token.TokenKind.Eof) {
            return Spacing.Alone;
        } else {
            return Spacing.JointHidden;
        }
    }
}
