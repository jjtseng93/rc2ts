import {bind,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {orderingInputs} from "./ordering-inputs";
import {find} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";
import {enumChoices} from "./walk-types";

// Validate alternatives against the resolved enum, including payload
// patterns. Every arm here is a pure value or a direct return. Keep
// branches that inspect types and operands outside the dispatch tables.
function alternatives(ctx:RecordIndex,name:string,tokens:Row,rank:boolean){
  const choices=enumChoices(find(ctx.scope,name)),seen=new Set<string>();
  const rows=parts(tokens).map(arm=>{
    const arrow=top(arm,"=>"),value=arm.slice(arrow+1);
    const names=parts(arm.slice(0,arrow),"|").map(pattern=>{
      const key=pattern[2],variant=choices.get(key);
      need(pattern[0]===name&&pattern[1]==="::"&&variant&&!seen.has(key),"unknown or duplicate alternative");
      seen.add(key);
      const patternText=pattern.slice(3).join("");
      need(variant.fields?patternText==="{..}":variant.tuple?
        patternText==="(..)"||variant.tuple.length===1&&patternText==="(_)":!patternText,"incompatible variant payload");
      return name+"."+key;
    });
    need(names.length>0&&value.length>0,"incomplete arm");
    if(rank){
      need(names.length===1&&value.length===1&&/^(0|[1-9]\d*)$/.test(value[0])&&Number.isSafeInteger(Number(value[0])),"integer rank");
      return "            "+names[0]+","+value[0]+",";
    }
    const tags="        ["+names.join(",")+"],";
    if(bind(value,"return false"))return tags+"false";
    const a=bind(value,"(@flag,*op)")??read(value,"(@flag,BinOp::@next)");
    const flag=a.flag[0],next=a.next?.[0];
    need((flag==="true"||flag==="false")&&(!next||choices.has(next)),"operator result");
    return tags+"["+flag+","+(next?name+"."+next:"op.v")+"]";
  });
  need(seen.size===choices.size,"incomplete variant coverage");
  return rows.join(rank?"\n":",\n");
}

function parse(items:Row){
  return {a:read(items,`pub(super) fn @canonicalize_binary_operations<'tcx, 'body>(
    tcx: TyCtxt<'tcx>,
    @local_decls: &'body LocalDecls<'tcx>,
    op: &mut BinOp,
    lhs: &mut Operand<'tcx>,
    rhs: &mut Operand<'tcx>,
) -> bool {
    fn @needs_swap<T: std::cmp::Ord>(lhs: &T, rhs: &T) -> Option<bool> {
        use std::cmp::Ordering;
        match lhs.cmp(rhs) {
            Ordering::Less => Some(false),
            Ordering::Equal => None,
            Ordering::Greater => Some(true),
        }
    }
    fn @projection_rank<'tcx>(proj: &ProjectionElem<Local, Ty<'tcx>>) -> usize {
        match proj { @@@ranks }
    }
    fn @needs_swap_operands<'tcx>(lhs: &Operand<'tcx>, rhs: &Operand<'tcx>) -> bool {
        let (lhs, rhs) = match (lhs, rhs) {
            (Operand::Constant(_), Operand::Copy(_) | Operand::Move(_)) => return true,
            (Operand::Copy(lhs) | Operand::Move(lhs), Operand::Copy(rhs) | Operand::Move(rhs)) => {
                (lhs, rhs)
            }
            _ => return false,
        };
        if let Some(@ns) = @needs_swap(&lhs.local, &rhs.local) {
            return @ns;
        }
        let @lhs_proj = lhs.projection;
        let @rhs_proj = rhs.projection;
        if let Some(@ns) = @needs_swap(&@lhs_proj.len(), &@rhs_proj.len()) {
            return @ns;
        }
        for (@lhs_proj, @rhs_proj) in @lhs_proj.iter().zip(@rhs_proj.iter()) {
            if let Some(@ns) = match (@lhs_proj, @rhs_proj) {
                (ProjectionElem::Field(lhs, _), ProjectionElem::Field(rhs, _)) => {
                    @needs_swap(&lhs, &rhs)
                }
                (ProjectionElem::Index(lhs), ProjectionElem::Index(rhs)) => @needs_swap(&lhs, &rhs),
                (
                    ProjectionElem::ConstantIndex { offset: l0, min_length: l1, from_end: l2 },
                    ProjectionElem::ConstantIndex { offset: r0, min_length: r1, from_end: r2 },
                ) => @needs_swap(&(l0, l1, l2), &(r0, r1, r2)),
                (
                    ProjectionElem::Subslice { from: l0, to: l1, from_end: l2 },
                    ProjectionElem::Subslice { from: r0, to: r1, from_end: r2 },
                ) => @needs_swap(&(l0, l1, l2), &(r0, r1, r2)),
                (ProjectionElem::Downcast(l0, l1), ProjectionElem::Downcast(r0, r1)) => {
                    @needs_swap(&(l0, l1), &(r0, r1))
                }
                _ => @needs_swap(&@projection_rank(&@lhs_proj), &@projection_rank(&@rhs_proj)),
            } {
                return @ns;
            }
        }
        false
    }
    let (@needs_integral, @new_op) = match *op { @@@arms };
    if @needs_integral && !lhs.ty(@local_decls, tcx).is_integral() {
        return false;
    }
    if @needs_swap_operands(lhs, rhs) {
        *op = @new_op;
        std::mem::swap(lhs, rhs);
        true
    } else {
        false
    }
}`)};
}

// Paired slice comparison. After the length comparison succeeds a
// single bounded loop is equivalent to zip; a mismatch returns early.
export function operandOrdering(tokens:Row,get:()=>RecordIndex){
  if(!["ProjectionElem","BinOp","Operand","swap","Ord","Ordering","is_integral"].every(k=>tokens.includes(k)))return;
  const {d,a,notes,emit}=visitorSource(tokens,parse),ctx=get();
  const names=new Set(["rustc_middle::mir","rustc_middle::ty::Ty","rustc_middle::ty::TyCtxt"]);
  for(const u of d.uses){
    const p=u.path.join("::");
    need(!u.vis&&!u.extern&&names.delete(p)&&u.glob===(p==="rustc_middle::mir")&&(u.glob||u.local===u.path.at(-1)),"operator import");
  }
  need(!names.size&&!d.modules.length&&["Some","None","Option"].every(k=>ctx.scope.prelude(k)),"operator scope");
  distinct([...Object.entries(a).filter(([k])=>k!=="ranks"&&k!=="arms").map(([,r])=>r[0]),
    "lhs","rhs","l","r","op","tcx","std","i","proj","Some","None","Ordering","Operand","BinOp","ProjectionElem","choose","match","tuple","pair","is","l0","l1","l2","r0","r1","r2","Local","LocalDecls","TyCtxt","Ty","Ref","Mut","Option"]);
  const api=orderingInputs(ctx);
  const ranks=alternatives(ctx,"ProjectionElem",a.ranks,true),arms=alternatives(ctx,"BinOp",a.arms,false);
  return notes(0,"use")+`import {Local,LocalDecls,ProjectionElem,Operand,BinOp,Ty,TyCtxt,bool,usize,Option,Some,None,Ref,Mut,is,match,std,tuple,pair,choose} from "${api}";
`+notes(0,"fn","canonicalize_binary_operations")+emit`export function @canonicalize_binary_operations<tcx,body>(
    tcx:TyCtxt<tcx>,
    @local_decls:LocalDecls<tcx>,
    op:Mut<BinOp>,
    lhs:Ref<Operand<tcx>>,
    rhs:Ref<Operand<tcx>>,
):bool{
    function @needs_swap<T extends std.cmp.Ord>(lhs:T,rhs:T):Option<bool>{
        const {Ordering}=std.cmp;
        return choose(std.cmp.Ord.cmp(lhs,rhs),
            Ordering.Less,Some(false),
            Ordering.Equal,None,
            Ordering.Greater,Some(true),
        );
    }
    function @projection_rank<tcx>(proj:ProjectionElem<Local,Ty<tcx>>):usize{
        return choose(proj.kind,
${ranks}
        );
    }
    function @needs_swap_operands<tcx>(lhs:Operand<tcx>,rhs:Operand<tcx>):bool{
        if(Operand.Constant(lhs)&&(Operand.Copy(rhs)||Operand.Move(rhs)))return true;
        if((Operand.Copy(lhs)||Operand.Move(lhs))&&(Operand.Copy(rhs)||Operand.Move(rhs))){
            let l=lhs.place,r=rhs.place;
            let @ns=@needs_swap(l.local,r.local);
            if(@ns!=null)return @ns;
            let @lhs_proj=l.projection;
            let @rhs_proj=r.projection;
            @ns=@needs_swap(@lhs_proj.length,@rhs_proj.length);
            if(@ns!=null)return @ns;
            for(let i=0;i<@lhs_proj.length;i++){
                let l=@lhs_proj[i],r=@rhs_proj[i];
                if(is(l,ProjectionElem.Field)&&is(r,ProjectionElem.Field)){
                    @ns=@needs_swap(l.Field[0],r.Field[0]);
                }else if(is(l,ProjectionElem.Index)&&is(r,ProjectionElem.Index)){
                    @ns=@needs_swap(l.Index,r.Index);
                }else if(is(l,ProjectionElem.ConstantIndex)&&is(r,ProjectionElem.ConstantIndex)){
                    let {offset:l0,min_length:l1,from_end:l2}=l;
                    let {offset:r0,min_length:r1,from_end:r2}=r;
                    @ns=@needs_swap(tuple(l0,l1,l2),tuple(r0,r1,r2));
                }else if(is(l,ProjectionElem.Subslice)&&is(r,ProjectionElem.Subslice)){
                    let {from:l0,to:l1,from_end:l2}=l;
                    let {from:r0,to:r1,from_end:r2}=r;
                    @ns=@needs_swap(tuple(l0,l1,l2),tuple(r0,r1,r2));
                }else if(is(l,ProjectionElem.Downcast)&&is(r,ProjectionElem.Downcast)){
                    @ns=@needs_swap(pair(l.Downcast),pair(r.Downcast));
                }else @ns=@needs_swap(@projection_rank(l),@projection_rank(r));
                if(@ns!=null)return @ns;
            }
        }
        return false;
    }
    let [@needs_integral,@new_op]=match(op.v,
${arms});
    if(@new_op==null)return false;
    if(@needs_integral&&!lhs.v.ty(@local_decls,tcx).is_integral())return false;
    if(@needs_swap_operands(lhs.v,rhs.v)){
        op.v=@new_op;
        std.mem.swap(lhs,rhs);
        return true;
    }else{return false;}
}
`+notes(0);
}
