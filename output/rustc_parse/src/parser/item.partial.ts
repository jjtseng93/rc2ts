import { AttrVec, Crate, Defaultness, Item, ItemKind, ModSpans, Visibility, VisibilityKind } from "../../../rustc_ast/src/ast.partial";
import { Case } from "../../../rustc_ast/src/util/case";
import { AllowConstBlockItems, FollowedByType, ForceCollect } from "./mod.partial";
import { Parser as Base, FnContext, FnParseMode } from "./function.partial";
import { ExpTokenPair, exp } from "./token_type.partial";
import { PResult, Box, Span, Option, None, ThinVec, err, DUMMY_NODE_ID } from "../../../../src/parser";

export class Parser extends Base {
    public parse_crate_mod(): PResult<Crate> {
        let self = this;
        let { attrs, items, spans } = self.parse_mod(exp.Eof);
        return new Crate({ attrs, items, spans, id: DUMMY_NODE_ID, is_placeholder: false });
    }

    public parse_mod(term: ExpTokenPair): PResult<{ attrs: AttrVec, items: ThinVec<Box<Item>>, spans: ModSpans }> {
        let self = this;
        let lo = self.token.span;
        let attrs = self.parse_inner_attributes();
        let post_attr_lo = self.token.span;
        let items:ThinVec<Box<Item>> = ThinVec.new();
        for (;;) {
            let item = self.parse_item(ForceCollect.No, AllowConstBlockItems.Yes);
            if (item === None) break;
            items.push(item);
        }
        if (!self.eat(term)) return err();
        let inject_use_span = Span.with_hi(post_attr_lo, post_attr_lo.lo);
        let mod_spans = { inner_span: Span.to(lo, self.prev_token.span), inject_use_span };
        return { attrs, items, spans: mod_spans };
    }

    public parse_item(force_collect: ForceCollect, allow_const_block_items: AllowConstBlockItems): PResult<Option<Box<Item>>> {
        let self = this;
        let fn_parse_mode: FnParseMode = { req_name: () => true, context: FnContext.Free, req_body: true, allow_const_params: true };
        return self.parse_item_(fn_parse_mode, force_collect, allow_const_block_items);
    }

    parse_item_(fn_parse_mode: FnParseMode, force_collect: ForceCollect, const_block_items_allowed: AllowConstBlockItems): PResult<Option<Item>> {
        let self = this;
        if (self.check(exp.Pound)) return err();
        let { attrs } = self.parse_outer_attributes();
        return self.parse_item_common(attrs, true, false, fn_parse_mode, force_collect, const_block_items_allowed);
    }

    public parse_item_common(attrs: AttrVec, mac_allowed: boolean, attrs_allowed: boolean, fn_parse_mode: FnParseMode, force_collect: ForceCollect, allow_const_block_items: AllowConstBlockItems): PResult<Option<Item>> {
        if (force_collect !== ForceCollect.No) return err();
        let lo = this.token.span;
        let vis = this.parse_visibility(FollowedByType.No);
        let def = this.parse_defaultness();
        let kind = this.parse_item_kind(attrs, mac_allowed, allow_const_block_items, lo, vis, def, fn_parse_mode, Case.Sensitive);
        if (kind !== None) {
            let span = Span.to(lo, this.prev_token.span);
            let id = DUMMY_NODE_ID;
            let item = { attrs, id, kind, vis, span, tokens: None };
            return item;
        }
        if (vis.kind !== VisibilityKind.Inherited) return err();
        if (!attrs_allowed) this.recover_attrs_no_item(attrs);
        return None;
    }

    parse_item_kind(attrs: AttrVec, macros_allowed: boolean, allow_const_block_items: AllowConstBlockItems, lo: Span, vis: Visibility, def: Defaultness, fn_parse_mode: FnParseMode, $case: Case): PResult<Option<ItemKind>> {
        let self = this;
        let check_pub = def === Defaultness.Implicit;
        if (!self.check_fn_front_matter(check_pub, $case)) return None;
        let defaultness = def;
        let { ident, sig, generics, contract, body } = self.parse_fn(attrs, fn_parse_mode, lo, vis, $case);
        let info = ItemKind.Fn(Box.new({ defaultness, ident, sig, generics, contract, body, define_opaque: None, eii_impl: None }));
        return info;
    }

    recover_attrs_no_item(attrs: AttrVec): PResult<void> {
        let self = this;
        if (!attrs.length) return;
        let end = attrs[attrs.length - 1];
        if (!end || !("span" in end)) return err();
        let msg = "expected item after doc comment";
        let error = self.psess.dcx().struct_span_fatal(end.span, msg);
        error.emit_fatal();
    }

    parse_defaultness(): Defaultness {
        let self = this;
        if (self.check_keyword(exp.Default) || self.eat_keyword(exp.Final)) return err();
        return Defaultness.Implicit;
    }

}
