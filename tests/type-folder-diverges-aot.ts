import {Diverges as D,always,is_always,And,Or,AndEq,OrEq} from "../output/rustc_hir_typeck/src/diverges";
const p=always(8n),q=D.Always({span:11n,custom_note:"🦀"}),cell={v:D.Maybe as D};
console.log(And.bitand(q,p).kind,Or.bitor(p,D.WarnedAlways).kind);
OrEq.bitor_assign(cell,q);
const v=cell.v;
if(v.kind==="Always")console.log(v.span,v.custom_note,is_always(v));
AndEq.bitand_assign(cell,D.Maybe);
console.log(is_always(cell.v));
