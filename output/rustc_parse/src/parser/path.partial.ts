import { looks } from "../../../../src/parse-cursor";
import { Token, TokenKind as K } from "../../../rustc_ast/src/token.partial";
import { Generics, Path, PathSegment } from "../../../rustc_ast/src/ast.partial";
import { Ident, Span, ThinVec, Option, Ref, Ok, PathTripleColon, unsupported } from "../../../../src/path";
import { Parser as Base } from "./mod.partial";
import { exp, TokenType } from "./token_type.partial";

export enum PathStyle {
    Expr,
    Pat,
    Type,
    Mod,
}

export class Parser extends Base {
    public parse_path(style: PathStyle): Path {
        let self = this;
        return self.parse_path_inner(style, null);
    }
    public parse_path_inner(style: PathStyle, ty_generics: Option<Generics>): Path {
        let self = this;
        let lo = self.token.span;
        let path_span = new Ref<Option<Span>>(null);
        let segments = [] as ThinVec<PathSegment>;
        let mod_sep_ctxt = Span.ctxt(self.token.span);
        if (self.eat_path_sep()) {
            chain_span(path_span, self.prev_token.span);
            segments.push(PathSegment.path_root(Span.with_ctxt(Span.shrink_to_lo(lo), mod_sep_ctxt)));
        }
        self.parse_path_segments_with_path_span(segments, style, ty_generics, path_span);
        return Ok(new Path(path_span.unwrap(), segments));
    }
    public parse_path_segments(segments: ThinVec<PathSegment>, style: PathStyle, ty_generics: Option<Generics>): void {
        let self = this;
        return self.parse_path_segments_with_path_span(segments, style, ty_generics, new Ref(null));
    }
    parse_path_segments_with_path_span(segments: ThinVec<PathSegment>, style: PathStyle, ty_generics: Option<Generics>, path_span: Ref<Option<Span>>): void {
        let self = this;
        for (;;) {
            let segment = self.parse_path_segment_with_path_span(style, ty_generics, path_span);
            segments.push(segment);
            if (self.is_import_coupler() || !self.eat_path_sep()) {
                return;
            }
            chain_span(path_span, self.prev_token.span);
        }
    }
    public eat_path_sep(): boolean {
        let self = this;
        let result = self.eat(exp.PathSep);
        if (result && self.may_recover()) {
            if (self.eat_noexpect(K.Colon)) {
                self.psess.diagnostics.push(PathTripleColon(self.prev_token.span));
            }
        }
        return result;
    }
    public parse_path_segment(style: PathStyle, ty_generics: Option<Generics>): PathSegment {
        let self = this;
        return self.parse_path_segment_with_path_span(style, ty_generics, new Ref(null));
    }
    parse_path_segment_with_path_span(style: PathStyle, ty_generics: Option<Generics>, path_span: Ref<Option<Span>>): PathSegment {
        let self = this;
        let ident = self.parse_path_segment_ident();
        chain_span(path_span, self.prev_token.span);
        let is_args_start = looks(K.Lt, K.Shl, K.OpenParen, K.LArrow);
        let check_args_start = (parser: Parser) => {
            parser.expected_token_types.insert(TokenType.Lt);
            parser.expected_token_types.insert(TokenType.OpenParen);
            return is_args_start(parser.token);
        };
        let is_missing_turbofish_for_lifetime = (parser: Parser) => {
            return parser.token.kind === K.Lt && parser.may_recover() && style === PathStyle.Expr && parser.look_ahead(1, looks("is_lifetime")) && parser.look_ahead(2, looks(K.Gt, K.Comma));
        };
        if (style === PathStyle.Type && check_args_start(self) || style !== PathStyle.Mod && self.check_path_sep_and_look_ahead(is_args_start) || is_missing_turbofish_for_lifetime(self)) unsupported();
        return Ok(PathSegment.from_ident(ident));
    }
    public parse_path_segment_ident(): Ident {
        let self = this;
        let ident = self.token.non_raw_ident();
        if (ident !== null && ident.is_path_segment_keyword()) {
            self.bump();
            return Ok(ident);
        } else {
            return self.parse_ident();
        }
    }
}

function chain_span(node_span: Ref<Option<Span>>, span: Span) {
    node_span.value = node_span.value === null ? span : Span.to(node_span.value, span);
}
