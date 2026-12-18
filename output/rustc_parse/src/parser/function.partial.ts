import { AttrVec, Block, BlockCheckMode, FnContract, FnDecl, FnHeader, FnSig, Generics, Param, Visibility } from "../../../rustc_ast/src/ast.partial";
import { Case } from "../../../rustc_ast/src/util/case";
import { Edition } from "../../../rustc_span/src/edition.partial";
import { Parser as Base, AllowPlus, RecoverQPath, RecoverReturnSign } from "./ty.partial";
import { looksFn } from "../../../../src/parse-cursor";
import { PResult, Box, Ident, Span, Option, None, Some, ThinVec, token as TokenKind, exp, err, parseElement } from "../../../../src/parser";

type ReqName = (edition: Edition, dots: IsDotDotDot) => boolean;

export enum IsDotDotDot {
    Yes,
    No,
}

export interface FnParseMode {
    req_name: ReqName,
    context: FnContext,
    req_body: boolean,
    allow_const_params: boolean,
}

export enum FnContext {
    Free,
    FunctionPtrType,
    ParenthesizedArgumentList,
    Trait,
    Impl,
}

export enum FrontMatterParsingMode {
    Function,
    FunctionPtrType,
}

export class Parser extends Base {
    public parse_fn(attrs: AttrVec, fn_parse_mode: FnParseMode, sig_lo: Span, vis: Visibility, $case: Case): PResult<{ ident: Ident, sig: FnSig, generics: Generics, contract: Option<Box<FnContract>>, body: Option<Box<Block>> }> {
        let self = this;
        let header = self.parse_fn_front_matter(vis, $case, FrontMatterParsingMode.Function);
        let ident = self.parse_ident();
        let generics = self.parse_generics();
        let decl = self.parse_fn_decl(fn_parse_mode, AllowPlus.Yes, RecoverReturnSign.Yes);
        decl = Box.new(decl);
        let fn_params_end: Option<Span> = Span.shrink_to_hi(self.prev_token.span);
        let contract = self.parse_contract();
        generics.where_clause = self.parse_where_clause();
        fn_params_end = generics.where_clause.has_where_token ? Some(fn_params_end) : None;
        let sig_hi = Span.with_hi(self.prev_token.span, self.prev_token.span.hi);
        let body = self.parse_fn_body(attrs, ident, sig_hi, fn_parse_mode.req_body, fn_params_end);
        let fn_sig_span = Span.to(sig_lo, sig_hi);
        return { ident, sig: { header, decl, span: fn_sig_span }, generics, contract, body };
    }

    parse_fn_body(attrs: AttrVec, ident: Ident, sig_hi: Span, req_body: boolean, fn_params_end: Option<Span>): PResult<Option<Box<Block>>> {
        let self = this;
        let has_semi = req_body ? self.token.kind === TokenKind.Semi : self.check(exp.Semi);
        if (has_semi) {
            self.expect(exp.Semi);
            sig_hi.hi = self.prev_token.span.hi;
            return None;
        }
        if (!self.check(exp.OpenBrace)) return err();
        let prev_in_fn_body = self.in_fn_body;
        self.in_fn_body = true;
        try {
            let res = self.parse_block_common(self.token.span, BlockCheckMode.Default, None);
            for (const attr of res.attrs) attrs.push(attr);
            return res.block;
        } finally {
            self.in_fn_body = prev_in_fn_body;
        }
    }

    public check_fn_front_matter(check_pub: boolean, $case: Case): boolean {
        let self = this;
        if ($case !== Case.Sensitive) return err();
        const ALL_QUALS = [exp.Pub, exp.Gen, exp.Const, exp.Async, exp.Unsafe, exp.Safe, exp.Extern];
        let quals = check_pub ? ALL_QUALS : [exp.Gen, exp.Const, exp.Async, exp.Unsafe, exp.Safe, exp.Extern];
        return self.check_keyword_case(exp.Fn, $case) ||
            quals.some(q => self.check_keyword_case(q, $case)) && self.look_ahead(1, looksFn(quals));
    }

    public parse_fn_front_matter(orig_vis: Visibility, $case: Case, parsing_mode: FrontMatterParsingMode): PResult<FnHeader> {
        let self = this;
        let constness = self.parse_constness($case);
        let coroutine_marker = self.parse_coroutine_marker($case);
        let safety = self.parse_safety($case);
        let ext = self.parse_extern($case);
        if (!self.eat_keyword_case(exp.Fn, $case)) return err();
        return { constness, safety, coroutine_marker, ext };
    }

    public parse_fn_decl(fn_parse_mode: FnParseMode, ret_allow_plus: AllowPlus, recover_return_sign: RecoverReturnSign): PResult<FnDecl> {
        let self = this;
        return { inputs: self.parse_fn_params(fn_parse_mode), output: self.parse_ret_ty(ret_allow_plus, RecoverQPath.Yes, recover_return_sign) };
    }

    public parse_fn_params(fn_parse_mode: FnParseMode): PResult<ThinVec<Param>> {
        let self = this;
        let [params] = self.parse_paren_comma_seq(parseElement("Param"));
        return params;
    }

}
