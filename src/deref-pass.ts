import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {derefInputs} from "./deref-inputs";

function parse(row:Row){
  const a=read(row,`
pub(super) struct @Derefer;

struct @DerefChecker<'@borrow, '@life> {
    tcx: TyCtxt<'@life>,
    @patcher: MirPatch<'@life>,
    @local_decls: &'@borrow LocalDecls<'@life>,
    @add_deref_metadata: bool,
}

impl<'@borrow, '@life> MutVisitor<'@life> for @DerefChecker<'@borrow, '@life> {
    fn tcx(&self) -> TyCtxt<'@life> {
        self.tcx
    }

    fn visit_place(&mut self, @place: &mut Place<'@life>, @cntxt: PlaceContext, @loc: Location) {
        if !@place.projection.is_empty()
            && @cntxt != PlaceContext::NonUse(VarDebugInfo)
            && @place.projection[1..].contains(&ProjectionElem::Deref)
        {
            let mut @place_local = @place.local;
            let mut @last_len = 0;
            let mut @last_deref_idx = 0;

            for (@idx, @elem) in @place.projection[0..].iter().enumerate() {
                if *@elem == ProjectionElem::Deref {
                    @last_deref_idx = @idx;
                }
            }

            for (@idx, (@p_ref, @p_elem)) in @place.iter_projections().enumerate() {
                if !@p_ref.projection.is_empty() && @p_elem == ProjectionElem::Deref {
                    let @ty = @p_ref.ty(self.@local_decls, self.tcx).ty;
                    let @temp = self.@patcher.new_local_with_info(
                        @ty,
                        self.@local_decls[@p_ref.local].source_info.span,
                        if self.@add_deref_metadata {
                            LocalInfo::DerefTemp
                        } else {
                            LocalInfo::Boring
                        },
                    );


                    let @deref_place = Place::from(@place_local)
                        .project_deeper(&@p_ref.projection[@last_len..], self.tcx);

                    self.@patcher.add_assign(
                        @loc,
                        Place::from(@temp),
                        if self.@add_deref_metadata {
                            Rvalue::CopyForDeref(@deref_place)
                        } else {




                            Rvalue::Use(Operand::Copy(@deref_place), WithRetag::No)
                        },
                    );
                    @place_local = @temp;
                    @last_len = @p_ref.projection.len();

                    if @idx == @last_deref_idx {
                        let @temp_place =
                            Place::from(@temp).project_deeper(&@place.projection[@idx..], self.tcx);
                        *@place = @temp_place;
                    }
                }
            }
        }
    }
}

pub(super) fn @deref_finder<'@life>(
    tcx: TyCtxt<'@life>,
    body: &mut Body<'@life>,
    @add_deref_metadata: bool,
) {
    let @patch = MirPatch::new(body);
    let mut @checker =
        @DerefChecker { tcx, @patcher: @patch, @local_decls: &body.local_decls, @add_deref_metadata };

    for (@bb, @data) in body.basic_blocks.as_mut_preserves_cfg().iter_enumerated_mut() {
        @checker.visit_basic_block_data(@bb, @data);
    }

    @checker.@patcher.apply(body);
}

impl<'@life> crate::MirPass<'@life> for @Derefer {
    fn run_pass(&self, tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        @deref_finder(tcx, body, true);
    }

    fn policy(&self, _ctx: &crate::PassCtx<'_>) -> PassPolicy {

        PassPolicy::Required
    }
}
`);
  const seen=new Set("self tcx body blocks i InputPlace NonUseContext PassPolicy LocalInfo Place Object MirPatch Operand Rvalue WithRetag BasicBlock".split(" "));
  for(const [key,[v]] of Object.entries(a)){
    if(key==="life"||key==="borrow"){
      need(typeName(v)===v,"lifetime");
      continue;
    }
    need(!seen.has(typeName(v)),"overlapping mutable binding "+v);
    seen.add(v);
  }
  return {a};
}

export function derefPass(tokens:Row,get:()=>RecordIndex){
  if(!["MutVisitor","MirPatch","iter_projections","DerefTemp","new_local_with_info","project_deeper"].every(t=>tokens.includes(t)))return;
  const {a,d,emit,notes}=visitorSource(tokens,parse);
  const {api,patch}=derefInputs(get(),d);
  const entries=["idx","p_ref","p_elem"].map(k=>k===a[k][0]?k:k+":"+typeName(a[k][0])).join(",");
  return notes(0,"use")+emit`import {NonUseContext,PlaceContext,MutVisitor,TyCtxt,Place,InputPlace,Body,LocalDecls,BasicBlock,Location,LocalInfo,Rvalue,Operand,WithRetag,bool} from "${api}";
import * as crate from ".";
import {PassPolicy} from ".";
import {MirPatch} from "${patch}";
class @DerefChecker<@life> extends MutVisitor<@life>{
    constructor(public _tcx:TyCtxt<@life>,public @patcher:MirPatch<@life>,public @local_decls:LocalDecls<@life>,public @add_deref_metadata:bool){super();}
    tcx():TyCtxt<@life>{return this._tcx;}
    visit_place(@place:InputPlace<@life>,@cntxt:PlaceContext,@loc:Location){
        const self=this;
        if(@place.projection.length && !(@cntxt.tag==="NonUse" && @cntxt.data===NonUseContext.VarDebugInfo)
            && @place.projection.some((@elem,i)=>i>0&&@elem.kind==="Deref")){
            let @place_local=@place.local;
            let @last_len=0;
            let @last_deref_idx=0;
            for(let @idx=0;@idx<@place.projection.length;@idx++){
                let @elem=@place.projection[@idx];
                if(@elem.kind==="Deref")@last_deref_idx=@idx;
            }
            for(let {${entries}} of [...@place.iter_projections().enumerate()]){
                if(@p_ref.projection.length && @p_elem.kind==="Deref"){
                    let @ty=@p_ref.ty(self.@local_decls,self._tcx).ty;
                    let @temp=self.@patcher.new_local_with_info(@ty,
                        self.@local_decls[@p_ref.local>>>0].source_info.span,
                        self.@add_deref_metadata?LocalInfo.DerefTemp:LocalInfo.Boring);
${notes(20,"let","deref_place")}                    let @deref_place=Place.from<@life>(@place_local)
                        .project_deeper(@p_ref.projection.slice(@last_len),self._tcx);
                    self.@patcher.add_assign(@loc,Place.from(@temp),
                        self.@add_deref_metadata?Rvalue.CopyForDeref(@deref_place)
${notes(28,"Rvalue","::","Use")}                            :Rvalue.Use(Operand.Copy(@deref_place),WithRetag.No));
                    @place_local=@temp;
                    @last_len=@p_ref.projection.length;
                    if(@idx===@last_deref_idx){
                        let @temp_place=Place.from<@life>(@temp).project_deeper(@place.projection.slice(@idx),self._tcx);
                        Place.set(@place,@temp_place);
                    }
                }
            }
        }
    }
}
export function @deref_finder<@life>(tcx:TyCtxt<@life>,body:Body<@life>,@add_deref_metadata:bool){
    let @patch=MirPatch.new(body);
    let @checker=new @DerefChecker(tcx,@patch,body.local_decls,@add_deref_metadata);
    let blocks=body.basic_blocks.as_mut_preserves_cfg();
    BasicBlock.new(blocks.length);
    let @bb=0;
    for(let @data of blocks)@checker.visit_basic_block_data(BasicBlock.new(@bb++),@data);
    @checker.@patcher.apply(body);
}
export class @Derefer<@life> extends crate.MirPass<@life,Body<@life>>{
    readonly type_name="@Derefer";
    run_pass(tcx:TyCtxt<@life>,body:Body<@life>){
        @deref_finder(tcx,body,true);
    }
    policy(_ctx:crate.PassCtx<unknown>):PassPolicy{
${notes(8,"PassPolicy","::","Required")}        return PassPolicy.Required;
    }
}
`+notes(0);
}
