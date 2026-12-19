import { Binding, hir, $hir, Pat, BindingMode, Ident, Option, None } from "../../../src/lowering";
import { LoweringContext as Base } from "./path.partial";

export class LoweringContext<hir> extends Base<hir> {
    lower_pat(pattern: Pat): $hir<hir.Pat<hir>> {
        let self = this;
        return self.arena.alloc(self.lower_pat_mut(pattern));
    }

    lower_pat_mut(pattern: Pat): hir.Pat<hir> {
        let self = this;
        let pat_hir_id = self.lower_node_id(pattern.id);
        let node;
        switch (pattern.kind.tag) {
            case "Wild": node = hir.PatKind.Wild; break;
            case "Ident": {
                let {mode: binding_mode, ident, sub} = pattern.kind;
                let lower_sub = (cx: LoweringContext<hir>) => sub && cx.lower_pat(sub);
                node = self.lower_pat_ident(pattern, binding_mode, ident, pat_hir_id, lower_sub);
                break;
            }
        }
        return self.pat_with_node_id_of(pattern, node, pat_hir_id);
    }

    lower_pat_ident(p: Pat, annotation: BindingMode, ident: Ident, hir_id: hir.HirId, lower_sub: (cx: LoweringContext<hir>) => Option<hir.Pat<hir>>): hir.PatKind<hir> {
        let self = this;
        let res = self.get_partial_res(p.id)?.expect_full_res() ?? None;
        let binding_id;
        if (res instanceof Binding) {
            let id = res.id;
            if (id === p.id) {
                self.curr_owner.ident_and_label_to_local_id.set(id, hir_id.local_id);
                binding_id = hir_id;
            } else {
                binding_id = {
                    owner: self.curr_owner.owner_id(),
                    local_id: self.curr_owner.ident_and_label_to_local_id.get(id)!,
                };
                if (!binding_id.local_id) throw SyntaxError();
            }
        } else if (res === None) {
            self.curr_owner.ident_and_label_to_local_id.set(p.id, hir_id.local_id);
            binding_id = hir_id;
        } else throw SyntaxError();
        return hir.PatKind.Binding(annotation, binding_id, self.lower_ident(ident), lower_sub(self));
    }

    pat_wild_with_node_id_of(p: Pat, hir_id: hir.HirId): $hir<hir.Pat<hir>> {
        let self = this;
        return self.arena.alloc(self.pat_with_node_id_of(p, hir.PatKind.Wild, hir_id));
    }

    pat_with_node_id_of(p: Pat, kind: hir.PatKind<hir>, hir_id: hir.HirId): hir.Pat<hir> {
        let self = this;
        return { hir_id, kind, span: self.lower_span(p.span), default_binding_modes: true };
    }

}
