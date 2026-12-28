// A normalized environment folds explicit and extra bounds into two
// stores. Only free regions go into the relation; parameter and alias
// bounds use the ordered set. Preserve both trace and panic formats.
import {implementationItems} from "./associated-impl-syntax";
import {environmentInputs} from "./bound-environment-inputs";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function environmentSyntax(tokens:Row){
  const plan=implementationItems(tokens,["struct","type","impl"]);
  need(plan&&plan.items.length===3,"environment declarations");
  const [fields,set,impl]=plan.items,a:Capture={};
  requireShape(fields.d.row,`#[derive(Clone)]
    pub struct @record<'@life> {
        pub @param:ty::ParamEnv<'@life>,
        @map:FreeRegionMap<'@life>,
        @pairs:@set<'@life>,
        @known:Vec<ty::PolyTypeOutlivesClause<'@life>>,
        @higher:FxHashSet<ty::ArgOutlivesClause<'@life>>,
    }`,a);
  requireShape(set.d.row,"pub type @set<'@life>=FxIndexSet<ty::OutlivesClause<'@life,GenericKind<'@life>>>;",a);
  const row=impl.d.row,trace=row[row.indexOf("debug")+3],panic=row[row.indexOf("bug")+3];
  const event=stringToken(trace),msg=stringToken(panic);
  need(event&&msg&&event.split("{:?}").length===2&&!/[{}]/.test(event.replace("{:?}","")),"region trace");
  requireShape(row,`  impl<'@life> @record<'@life> {
      pub fn @entry(
          @param: ty::ParamEnv<'@life>,
          @known: Vec<ty::PolyTypeOutlivesClause<'@life>>,
          @extra: impl IntoIterator<Item = OutlivesBound<'@life>>,
          @higher: FxHashSet<ty::ArgOutlivesClause<'@life>>,
      ) -> Self {
          let mut @relation = TransitiveRelationBuilder::default();
          let mut @pairs = @set::default();

          for @bound in @explicit(@param).chain(@extra) {
              debug!(${trace}, @bound);
              match @bound {
                  OutlivesBound::RegionSubParam(@left, @type) => {
                      @pairs.insert(ty::OutlivesClause(GenericKind::Param(@type), @left));
                  }
                  OutlivesBound::RegionSubAlias(@left, @alias) => {
                      @pairs.insert(ty::OutlivesClause(GenericKind::Alias(@alias), @left));
                  }
                  OutlivesBound::RegionSubRegion(@left, @right) => match (@left.kind(), @right.kind()) {
                      (
                          ty::ReStatic | ty::ReEarlyParam(_) | ty::ReLateParam(_),
                          ty::ReStatic | ty::ReEarlyParam(_) | ty::ReLateParam(_),
                      ) => @relation.add(@left, @right),
                      (ty::ReError(_), _) | (_, ty::ReError(_)) => {}
                      (ty::ReVar(_), _) | (_, ty::ReVar(_)) => {}
                      _ => bug!(${panic}),
                  },
              }
          }

          @record {
              @param,
              @known,
              @map: FreeRegionMap { relation: @relation.freeze() },
              @pairs,
              @higher,
          }
      }

      pub fn @map(&self) -> &FreeRegionMap<'@life> {
          &self.@map
      }

      pub fn @pairs(&self) -> &@set<'@life> {
          &self.@pairs
      }

      pub fn @known(&self) -> &[ty::PolyTypeOutlivesClause<'@life>] {
          &self.@known
      }

      pub fn @higher(&self) -> &FxHashSet<ty::ArgOutlivesClause<'@life>> {
          &self.@higher
      }
  }`,a);
  const panicFmt=msg.replace("{"+a.left+":?}","{:?}").replace("{"+a.right+":?}","{:?}");
  need(msg.indexOf("{"+a.left+":?}")>=0&&msg.indexOf("{"+a.left+":?}")<msg.indexOf("{"+a.right+":?}")&&
    panicFmt.split("{:?}").length===3&&!/[{}]/.test(panicFmt.replaceAll("{:?}","")),"bound error format");
  distinct([a.entry,a.map,a.pairs,a.known,a.higher,"constructor"]);
  const imports=["FxHashSet","FxIndexSet","TransitiveRelationBuilder","ty","bug","debug",a.explicit,"GenericKind","FreeRegionMap","OutlivesBound"];
  distinct([...imports,a.record,a.set,a.param,a.pairs,a.known,a.higher,a.extra,a.relation,a.bound,a.left,a.right,
    a.alias,a.type,"Vec","IntoIterator","Self","impl","bounds","a","b","TypeError"]);
  return {plan,a,imports,trace,event,panicFmt};
}

export function boundEnvironment(tokens:Row,get:()=>RecordIndex){
  if(!["FxHashSet","FxIndexSet","TransitiveRelationBuilder","RegionSubRegion","OutlivesBound","GenericKind"].every(t=>tokens.includes(t)))return;
  const {plan,a,imports,trace,event,panicFmt}=environmentSyntax(tokens),ctx=get(),s=ctx.scope;
  const names=plan.groups.flat().map(u=>{
    const b=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&imports.includes(u.local)&&
      (u.local==="debug"||u.local==="bug"?!!s.macro([u.local])&&s.macro([u.local])?.owner.id===s.macro(u.path)?.owner.id:
        b&&sameBinding(s.find(u.path),b)),"environment input "+u.local);
    return u.local;
  });
  distinct(names);need(names.length===imports.length,"environment imports");
  verifyEvent(s,"debug",[trace,",",a.bound]);
  environmentInputs(ctx,a.explicit);
  const [fields,set,impl]=plan.items,notes=plan.notes;
  const annotations:Row=[];
  function mark(end:number,pad=""){
    annotations.push(notes(end).map(x=>pad+x+"\n").join(""));return "%NOTE%";
  }
  const comment=(t:string,pad:string)=>mark(impl.at+impl.d.row.indexOf(t)+1,pad);
  const named=(field:string,key:string)=>field===a[key]?field:field+":"+a[key];
  const code=substitute(`import {${names.join(", ")}, Vec, IntoIterator} from ${JSON.stringify(ctx.relative(s,"api"))};
${mark(fields.at+1)}export interface @record<@life>{
    @param:ty.ParamEnv<@life>
    @map:FreeRegionMap<@life>
${mark(fields.at+fields.d.row.indexOf(a.pairs)+1,"    ")}    @pairs:@set<@life>
    @known:Vec<ty.PolyTypeOutlivesClause<@life>>
${mark(fields.at+fields.d.row.indexOf(a.higher)+1,"    ")}    @higher:FxHashSet<ty.ArgOutlivesClause<@life>>
}
${mark(set.at+1)}export type @set<@life>=FxIndexSet<ty.OutlivesClause<@life,GenericKind<@life>>>
export const @set=FxIndexSet
${mark(impl.at+1)}export function impl<@life>(){
    type Self=@record<@life>
    return new class {
${comment("fn","    ")}    public @entry(
        @param:ty.ParamEnv<@life>,
        @known:Vec<ty.PolyTypeOutlivesClause<@life>>,
        @extra:IntoIterator<OutlivesBound<@life>>,
        @higher:FxHashSet<ty.ArgOutlivesClause<@life>>,
    ):Self{
        let @relation=TransitiveRelationBuilder.default<ty.Region<@life>>()
${comment(a.pairs,"        ")}        let @pairs=@set.default<@life>()
${comment("for","        ")}        let bounds=@explicit(@param).chain(@extra)
        for(let @bound=bounds.next();@bound!==null;@bound=bounds.next()){
            debug(%TRACE%)?.(@bound)
            switch(@bound.tag){
                case OutlivesBound.Tag.RegionSubParam:{
                    let {${named("r_a","left")},${named("param_b","type")}}=@bound
                    @pairs.insert(ty.OutlivesClause(GenericKind.Param(@type),@left))
                    break
                }
                case OutlivesBound.Tag.RegionSubAlias:{
                    let {${named("r_a","left")},${named("alias_b","alias")}}=@bound
                    @pairs.insert(ty.OutlivesClause(GenericKind.Alias(@alias),@left))
                    break
                }
${comment("RegionSubRegion","                ")}                case OutlivesBound.Tag.RegionSubRegion:{
                    let {${named("r_a","left")},${named("r_b","right")}}=@bound
                    let a=@left.kind().tag,b=@right.kind().tag
                    if((a===ty.ReStatic||a===ty.ReEarlyParam||a===ty.ReLateParam)&&
                        (b===ty.ReStatic||b===ty.ReEarlyParam||b===ty.ReLateParam))
                        @relation.add(@left,@right)
                    else if(a===ty.ReError||b===ty.ReError){}
${comment("ReVar","                    ")}                    else if(a===ty.ReVar||b===ty.ReVar){}
                    else bug(%PANIC%,@left,@right)
                    break
                }
                default: throw TypeError("invalid outlives bound")
            }
        }
        return {
            @param,
            @known,
            @map:new FreeRegionMap(@relation.freeze()),
            @pairs,
            @higher,
        }
    }
    public @map(self:Self):FreeRegionMap<@life>{
        return self.@map
    }
    public @pairs(self:Self):@set<@life>{
        return self.@pairs
    }
    public @known(self:Self):Vec<ty.PolyTypeOutlivesClause<@life>>{
        return self.@known
    }
    public @higher(self:Self):FxHashSet<ty.ArgOutlivesClause<@life>>{
        return self.@higher
    }
}
}`,a);
  return [code,...notes(Infinity),""].join("\n")
    .replace(/%NOTE%|%PANIC%|%TRACE%/g,key=>key==="%NOTE%"?annotations.shift()!:JSON.stringify(key==="%TRACE%"?event:panicFmt));
}
