// A mutable visitor with a stored context and two typed replacements.
// Link the trait exactly as expanded by Rust. Only the body entry needs
// a different loop when both leaf hooks on places are still defaults.
import {implementationItems} from "./associated-impl-syntax";
import {moduleSpec,publishPortions} from "./collection-graph";
import {distinct} from "./expansion-bridge";
import {visitorLoop} from "./filter-visitors";
import {binding} from "./flow-bindings";
import {flowTrait,unitImpl} from "./flow-traits";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import type {RecordBinding,RecordIndex} from "./record-index";
import {metadata,requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";
import {WalkBody} from "./walk-body";
import {publishWalkBody} from "./walk-collect";
import {compareWalker,mutablePeer} from "./walk-mut-check";
import {mutationInputs} from "./walk-mut-records";
import {setup} from "./walk-setup";

export function publishMutable(ctx:RecordIndex,trait:RecordBinding,a:Capture,ty:string){
  const {m,peer}=mutablePeer(trait);
  const names={visitor:peer.name,entry:"visit_body",bodyType:a.bodyType,local:"visit_local",index:a.index,
    context:"PlaceContext",location:a.location};
  const w=setup(ctx,peer,names,peer.owner),c=new WalkBody(ctx,w);
  c.visit(names.entry);
  need(m.life===w.life&&a.life===m.life,"inconsistent visitor lifetimes");
  const {params,via,actual,route}=compareWalker(m,w,[...c.methods.keys(),...w.base.code.keys()],a);
  const accessor=m.items.get(a.tcx);
  need(accessor&&!accessor.body,"missing context accessor");
  requireShape(accessor.decl.row,"fn @tcx<'@short>(&'@short self)->@receiver<'@life>;",a);
  const arg={...a,input:route.obj,forward:via.name};
  const edit=a.entry===names.entry,tail=edit?",":"";
  requireShape(params.decl.row,"fn @entry(&mut self,@input:&mut @bodyType<'@life>"+tail+"){self.@forward(@input);}",arg);
  requireShape(via.decl.row.slice(0,-via.body!.length-1),"fn @forward(&mut self,@input:&mut @bodyType<'@life>"+tail+"){",arg);
  const callback=(name:string,pattern:string)=>{
    const fn=m.items.get(name);
    need(fn?.body&&(c.methods.has(name)||edit&&w.base.code.has(name)),"unreachable visitor override");
    requireShape(fn.decl.row.slice(0,-fn.body.length-1),pattern,{...a});
  };
  callback(a.onValue,"fn @onValue(&mut self,@v:&mut @values<'@life>,@pos:@location,){");
  if(!edit)callback(a.onLocal,"fn @onLocal(&mut self,@k:@index,@p:&mut @locals<'@life>,){");
  // A single const-operand override can share the ordinary traversal,
  // but must still invalidate the CFG cache via BasicBlocks.as_mut().
  if(edit)need(a.onValue==="visit_const_operand"&&a.values==="ConstOperand"&&
    route.field==="basic_blocks"&&route.borrow==="as_mut","mutable body entry");
  const data=edit?ctx.provide(w.root,"edit",`import type * as m from "./mod.walk";
export {SourceInfo,Location,return_ty,type BasicBlock,type Local,type UserTypeAnnotationIndex} from "./mod.walk";
export type Body<T>=m.Body<T>&{basic_blocks:m.BasicBlocks<T>&{as_mut():m.BasicBlocks<T>}};
`):mutationInputs(c,a,route);
  const walker=publishWalkBody(c);

  const imports=trait.owner.source().uses.filter(row=>row.includes("*"));
  need(imports.length===1,"missing visitor import");
  const row=via.decl.row.slice(0,-via.body!.length-1);
  const source=[imports[0],m.head,["{"],params.decl.row,[...row,...actual,"}"],accessor.decl.row,["}"]]
    .map(r=>r.join(" ")).join("\n");
  const raw=c.methods.get(w.forward)!;
  const access=route.obj+"."+route.field+".";
  need(raw.startsWith(w.forward+"(")&&raw.split(access+"entries()").length===2,"unexpected mutable receiver");
  const words=new Set([...c.calls,...c.adapters,...w.schema.imports.keys(),w.a.bodyType]);
  words.delete(w.a.context);words.delete(w.a.tyContext);
  const walk=raw.replace(w.forward,via.name).replace(access+"entries()",access+route.borrow+"().entries()")
    .replace(/(?<!\.)\b\w+\b/g,name=>words.has(name)?"m."+name:name);
  function emit(walkModule:string){
    const ts=["import { "+peer.name+", "+w.a.tyContext+' } from "'+walkModule+'";',
      'import * as m from "'+data+'";',
      'import type { '+a.receiver+' } from "'+ty+'";',"",
      substitute("export abstract class @visitor<$@life> extends "+peer.name+"<$@life> {",a),
      substitute("    @entry(@input: m.@bodyType<$@life>) { this.@forward(@input); }",arg),indent(walk),
      substitute("    abstract @tcx(): @receiver<$@life>;",a),"}",""].join("\n");
    checkSimilarity(trait.owner.id+"::mut",source,ts);
    return ts;
  }
  const local=(suffix:string)=>"./"+ctx.relative(trait.owner,suffix).split("/").at(-1);
  const path=moduleSpec(trait.owner).slice(2)+(edit?"/edit":""),keyBase=edit?"edit":"mut";
  if(!edit)ctx.provide(trait.owner,keyBase,emit(local("walk")),path);
  function forInputs(contract:string){
    const walk=walker.forInputs(contract),key=walk.split("/").at(-1)!;
    const target=path+"/"+key;
    ctx.provide(trait.owner,keyBase+"."+key,emit(local("walk."+key)),target);
    return target;
  }
  return {data,path,forInputs};
}

export function mutableVisitorPass(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("impl")||!tokens.includes("struct")||!tokens.includes("mut")||!tokens.includes("*"))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.map(i=>i.kind).join()!=="struct,impl,struct,impl")return;
  const [object,visitor,unit,pass]=plan.items,a:Capture=Object.create(null);
  if(!shape(object.d.row,"struct @object<'@life>{@field:@receiver<'@life>,}",a)||
    !shape(unit.d.row,"pub(super) struct @name;",a)||
    !shape(visitor.d.row,`impl<'@life> @visitor<'@life> for @object<'@life>{
      fn @tcx(&self)->@receiver<'@life>{self.@field}
      fn @onValue(&mut self,@value:&mut @values<'@life>,_:@location){
        if let &mut @values::@source(@place)=@value{
          *@value=@values::@target(@operands::@copy(@place),@mode::@flag)
        }
      }
      fn @onLocal(&mut self,_:@index,@decl:&mut @locals<'@life>){
        if @decl.@test(){
          let @info=@decl.@storage.@borrow().@unwrap();
          **@info=@infoType::@unit;
        }
      }
    }`,a))return;
  const ctx=get(),{scope}=ctx;
  const impl=unitImpl(scope,pass.d);
  need(impl.name===a.name&&impl.life==="$"+a.life&&impl.receiver.name===a.receiver&&metadata(pass.d.attrs),"inconsistent visitor pass");
  Object.assign(a,{run:impl.run.name,input:impl.run.params[0].name,body:impl.run.params[1].name,
    bodyType:impl.data.name,trait:impl.trait.name});
  requireShape(impl.run.body!,"@object{@input}.@entry(@body);",a);
  need(a.input===a.field,"invalid visitor field");
  distinct([a.name,a.object,a.visitor,a.receiver,a.input,a.body,"m","crate"]);
  distinct([a.value,a.place,"m"]);distinct([a.decl,a.info,"m"]);
  const trait=binding(scope,a.visitor,"trait"),model=flowTrait(ctx,impl,visitorLoop);
  const uses=plan.groups.flat(),glob=uses.filter(u=>u.glob),named=new Set([a.visitor,a.receiver,model.info.name]);
  need(glob.length===1&&uses.every(u=>u.glob||!u.selfImport&&named.delete(u.local)&&
    sameBinding(scope.find(u.path),scope.find([u.local])!))&&!named.size&&!model.reads.length,"invalid visitor aliases");
  const root=impl.data.binding!.owner;
  for(const k of [a.location,a.values,a.operands,a.mode,a.index,a.locals,a.infoType,a.bodyType]){
    const b=binding(root,k);
    need(sameBinding(scope.find([k]),b)&&sameBinding(scope.find([...glob[0].path,k]),b),"shadowed MIR import");
  }
  need(sameBinding(trait.owner.find([a.receiver]),impl.receiver.binding!),"context binding mismatch");
  const use=uses.find(u=>u.local===a.receiver)!;
  const ty=ctx.typeImport(scope,use.path,true);
  const {data,path}=publishMutable(ctx,trait,a,ty);
  publishPortions(ctx,model.portions);
  const api=ctx.relative(impl.trait.via,"api",true);
  const emit=(s:string)=>substitute(s,a);
  const notes=(at:number,n:number)=>plan.notes(at).map(s=>" ".repeat(n)+s);
  return [...plan.notes(object.at+1),
    'import { '+a.visitor+' } from "'+path+'";',
    'import * as m from "'+data+'";',
    'import { '+a.receiver+' } from "'+ty+'";',
    'import * as crate from "'+api+'";',
    'import { '+model.info.name+' } from "'+api+'";',"",
    emit(`class @object<$@life> extends @visitor<$@life> {
    constructor(private _@field: @receiver<$@life>) { super(); }

    @tcx(): @receiver<$@life> {
        return this._@field;
    }

    @onValue(@value: m.@values<$@life>, _: m.@location) {
        let @place = @value.@source;
        if (@place) {`),
    ...notes(visitor.at+visitor.d.row.indexOf(a.target),12),
    emit(`            m.@values.set(@value, m.@values.@target(m.@operands.@copy(@place), m.@mode.@flag));
        }
    }

    @onLocal(_: m.@index, @decl: m.@locals<$@life>) {
        if (@decl.@test()) {
            let @info = @decl.@storage.@borrow().@unwrap();
            @info.value = m.@infoType.@unit;
        }
    }
}`),"",...plan.notes(unit.at+1),
    emit(`export class @name<$@life> extends crate.@trait<$@life> {
    type_name = "@name";

    @run(@input: @receiver<$@life>, @body: m.@bodyType<$@life>) {
        new @object(@input).@entry(@body);
    }`),"",...notes(Infinity,4),indent(model.policy),"}",""].join("\n");
}
