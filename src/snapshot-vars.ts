// Fold a variable only when it lies in the half-open range allocated by
// the discarded probe. All origin-bearing variants use a relative index.
import {print,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";

function originArm(row:Row,field:string,value:string,id:string,method:string,debug:boolean){
  const ty=field==="type_vars",float=field==="float_vars";
  const index=ty||float?"as_usize":"index";
  const topic="self.snapshot_vars."+field;
  const a=read(row,`{
    if ${topic}.0.contains(&@vid) {
      let @idx=@vid.${index}()-${topic}.0.start.${index}();
      let ${float?"FloatVariableOrigin{span,lint_id}":"@origin"}=${topic}.1[@idx];
      self.infcx.${method}(${float?"span,lint_id":"@origin"})
    } else {
      ${ty?"debug_assert!(self.infcx.inner.borrow_mut().type_variables().probe(@vid).is_unknown());":""}
      @value
    }
  }`,{value:[value],vid:[id]});
  if(value==="ty")a.value=["t"];
  const destructure=float?"[span, lint_id]":"@origin";
  const args=float?"span, lint_id":"@origin";
  const check=debug&&ty?'    if (!this.infcx.inner.borrow_mut().type_variables().probe(@vid).is_unknown()) throw Error("known variable");\n':"";
  return print(a,`if (this.snapshot_vars.${field}[0].contains(@vid)) {
    let @idx = @vid - this.snapshot_vars.${field}[0].start;
    let ${destructure} = this.snapshot_vars.${field}[1].at(@idx);
    return this.infcx.${method}(${args})
} else {
${check}    return @value
}`);
}

function inferred(a:Captures,ct:boolean,debug:boolean){
  const m=ct?read(a.ct,`{
    if let ty::ConstKind::Infer(@infer)=@value.kind(){
      match @infer {
        ty::InferConst::Var(@vid)=>@@replace
        ty::InferConst::Fresh(_)=>{unreachable!(@@msg)}
      }
    } else if @value.has_infer(){@value.super_fold_with(self)} else {@value}
  }`,{value:a.constant}):read(a.ty,`{
    if let ty::Infer(@infer)=@value.kind(){
      match @infer {
        ty::TyVar(@vid)=>@@replace
        ty::IntVar(@vid)=>@@int
        ty::FloatVar(@vid)=>@@float
        ty::FreshTy(_)|ty::FreshIntTy(_)|ty::FreshFloatTy(_)=>{unreachable!(@@msg)}
      }
    } else if @value.has_infer(){@value.super_fold_with(self)} else {@value}
  }`,{value:a.param});
  need(stringToken(m.msg[0]),"fresh variable diagnostic");
  const input=typeName(m.value[0]),name=input==="ty"?"t":input,id=typeName(m.vid[0]);
  distinct([name,id,"tag","kind","ty"]);
  const cases:string[]=[];
  if(ct){
    cases.push("case ty.InferConst.Var:",indent(originArm(m.replace,"const_vars",input,id,"next_const_var_with_origin",debug)),
      "case ty.InferConst.Fresh:");
  }else{
    const middle=read(m.int,`{if self.snapshot_vars.int_vars.contains(&@vid){self.infcx.next_int_var()}else{@value}}`,m);
    middle.value=[name];
    cases.push("case ty.TyVar:",indent(originArm(m.replace,"type_vars",input,id,"next_ty_var_with_origin",debug)),
      "case ty.IntVar:",print(middle,`    if (this.snapshot_vars.int_vars.contains(@vid)) {
        return this.infcx.next_int_var()
    } else { return @value }`),
      "case ty.FloatVar:",indent(originArm(m.float,"float_vars",input,id,"next_float_var",debug)),
      "case ty.FreshTy: case ty.FreshIntTy: case ty.FreshFloatTy:");
  }
  cases.push("    throw Error("+JSON.stringify(stringToken(m.msg[0]))+")");
  m.value=[name];
  const t=ct?"ty.Const<tcx>":"Ty<tcx>";
  const body=indent(indent(indent(cases.join("\n"))));
  return print(m,`fold_${ct?"const":"ty"}(@value: ${t}): ${t} {
    let kind = @value.kind();
    if (kind.tag === ty.${ct?"ConstTag":"TyKind"}.Infer) {
        let { tag, vid${id==="vid"?"":": "+id} } = kind.value;
        switch (tag) {
${body}
        }
    } else if (@value.has_infer()) {
        return @value.super_fold_with(this)
    } else { return @value }
}`);
}

export function snapshotFolder(record:Row,methods:Row,debug:boolean){
  read(record,`struct InferenceFudger<'a,'tcx>{infcx:&'a InferCtxt<'tcx>,snapshot_vars:SnapshotVarData<'tcx>,}`);
  const h=read(methods,`impl<'a,'tcx> TypeFolder<TyCtxt<'tcx>> for InferenceFudger<'a,'tcx>{
    fn cx(&self)->TyCtxt<'tcx>{self.infcx.tcx}
    fn fold_ty(&mut self,@param:Ty<'tcx>)->Ty<'tcx> @@ty
    fn fold_region(&mut self,@r:ty::Region<'tcx>)->ty::Region<'tcx>{
      if let ty::ReVar(@vid)=@r.kind() @@region else {@r}
    }
    fn fold_const(&mut self,@constant:ty::Const<'tcx>)->ty::Const<'tcx> @@ct
  }`);
  const reg=originArm(h.region,"region_vars",h.r[0],h.vid[0],"next_region_var",debug);
  const region=print(h,`fold_region(@r: ty.Region<tcx>): ty.Region<tcx> {
    let kind = @r.kind();
    if (kind.tag === ty.ReVar) {
        if (!("vid" in kind) || typeof kind.vid !== "number") throw Error("missing region index");
        let @vid = kind.vid;
${indent(indent(reg))}
    } else { return @r }
}`);
  return `class InferenceFudger<tcx> extends TypeFolder<TyCtxt<tcx>> {
    constructor(readonly infcx: InferCtxt<tcx>, readonly snapshot_vars: SnapshotVarData<tcx>) { super(); }
    cx(): TyCtxt<tcx> { return this.infcx.tcx }
${indent(inferred(h,false,debug))}
${indent(region)}
${indent(inferred(h,true,debug))}
}`;
}
