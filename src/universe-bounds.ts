// Const generic switches become runtime booleans shared by the factory
// and visitor. The wrappers are independent specializations: read both
// arguments from each call, including a possible all-false instance.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {tsName} from "./rust";
import {need} from "./traversal-model";
import {universeInputs} from "./universe-inputs";
import {substitute} from "./visitor-walker";

const bounds="@cx:InferCtxtLike<Interner=@I>,@I:Interner";
const call=bounds+",@T:TypeFoldable<@I>";
const flags="const @place:bool,const @infer:bool,";
const args="@infcx:&@cx,@t:@T,";
const params="'@life,"+bounds+","+flags;
const instance="@record<'@life,@cx,@I,@place,@infer>";

function wrappers(rows:Entry[],a:Capture,notes:(end:number)=>Row){
  const code:Row=[],names:Row=[];
  for(const w of rows){
    const row=w.d.row,start=row.indexOf("{"),end=row.indexOf(">",start);
    const left=row[end-3],right=row[end-1];
    need([left,right].every(t=>t==="true"||t==="false"),"const arguments");
    const b:Capture={};
    requireShape(row,`pub fn @fn<${call}${row[row.indexOf("(")-2]===","?",":""}>(${args})->UniverseIndex{
      @inner::<_,_,_,${left},${right}>(@infcx,@t)
    }`,b);
    need(!a.inner||a.inner===b.inner,"specialized visitor");
    distinct([b.inner,b.infcx,b.t,b.cx,b.I,b.T,"Interner","TypeFoldable","InferCtxtLike","UniverseIndex"]);
    a.inner=b.inner;names.push(b.fn);
    code.push(...notes(w.at+1),substitute(`export function @fn<@cx extends InferCtxtLike<@I>,@I extends Interner,@T extends TypeFoldable<@I>>(
    @infcx:@cx,@t:@T,
):UniverseIndex {
    return @inner(@infcx,@t,${left},${right})
}`,b),"");
  }
  return {code,names};
}

function methods(entries:Entry[],a:Capture){
  const [inner,record,factory,visitor]=entries;
  requireShape(inner.d.row,`fn @inner<${call},${flags}>(${args})->UniverseIndex{
    if !@record::<@cx,@I,@place,@infer>::@needs(&@t){return UniverseIndex::ROOT;}
    let mut @visitor=@record::<_,_,@place,@infer>::new(@infcx);
    let @t=@infcx.deeply_resolve_ignoring_regions(@t);
    @t.visit_with(&mut @visitor);
    @visitor.@getter()
  }`,a);
  const cache=record.d.row,cut=cache[cache.indexOf("Ty")+2];
  need(/^(?:0|[1-9]\d*)$/.test(cut)&&Number(cut)<=0xffff_ffff,"set threshold");
  requireShape(cache,`struct @record<${params}>{
    @maximum:UniverseIndex,@infcx:&'@life @cx,@cache:DelayedSet<@I::Ty,${cut}>,
  }`,a);
  requireShape(factory.d.row,`impl<${params}> ${instance}{
    fn new(@infcx:&'@life @cx)->Self{
      @record{@infcx,@maximum:UniverseIndex::ROOT,@cache:Default::default()}
    }
    fn @getter(self)->UniverseIndex{self.@maximum}
    #[instrument(ret,level="debug")]
    fn @needs<@T:TypeVisitable<@I>>(@t:&@T)->bool{
      (@place&&@t.has_placeholders())||(@infer&&@t.has_infer())
    }
  }`,a);
  const row=visitor.d.row;
  const events=row.flatMap((t,i)=>t==="debug"&&row[i+1]==="!"?[row[i+3]]:[]);
  const failure=row[row.indexOf("assert")+12];
  requireShape(row,`impl<${params}> TypeVisitor<@I> for ${instance}{
    type Result=();
    ${node(false,events[0],failure)}
    ${node(true,events[1],failure)}
    fn visit_region(&mut self,@r:Region<@I>){
      match @r.kind(){
        RegionKind::RePlaceholder(@p) if @place=>{self.@maximum=self.@maximum.max(@p.universe)}
        RegionKind::ReVar(@variable) if @infer=>{
          match self.@infcx.shallow_resolve_region_var(@variable).kind(){
            RegionKind::RePlaceholder(@p) if @place=>{self.@maximum=self.@maximum.max(@p.universe)}
            RegionKind::ReVar(@variable) if @infer=>{
              let @u=self.@infcx.universe_of_region(@variable).unwrap();
              debug!(${events[2]});
              self.@maximum=self.@maximum.max(@u);
            }
            _=>(),
          }
        }
        _=>(),
      }
    }
  }`,a);
  need(events.length===3&&events.every((v,i)=>v===`"var {${i===2?a.variable:a.inf}:?} in universe {${a.u}:?}"`)&&
    failure===`"we shouldn't visit {${a.t}:?} twice"`,"universe messages");
  if(tsName(a.variable)!==a.variable)a.variable+="_";
  return {events,cut,failure};
}

function node(constant:boolean,event:string,failure:string){
  const x=constant?"@c":"@t",kind=constant?"Const":"Ty",infer=constant?"rustc_type_ir::InferConst::Var":"InferTy::TyVar";
  const suffix=constant?"const":"ty";
  return `fn visit_${suffix}(&mut self,${x}:${constant?"Const<@I>":"@I::Ty"}){
    if !Self::@needs(&${x}){return;}
    ${constant?"":"if self.@cache.contains(&@t){return;}"}
    match ${x}.kind(){
      ${kind}Kind::Placeholder(@p) if @place=>{self.@maximum=self.@maximum.max(@p.universe)}
      ${kind}Kind::Infer(${infer}(@inf)) if @infer=>{
        let @u=self.@infcx.universe_of_${suffix}(@inf).unwrap();
        debug!(${event});
        self.@maximum=self.@maximum.max(@u);
      }
      _=>${x}.super_visit_with(self),
    }
    ${constant?"":"assert!(self.@cache.insert(@t),"+failure+");"}
  }`;
}

export function universeBounds(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["DelayedSet","TypeVisitor","deeply_resolve_ignoring_regions","shallow_resolve_region_var",
    "universe_of_ty","universe_of_const","universe_of_region"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["fn","struct","impl"]);
  need(plan&&plan.items.length>4,"bounds declarations");
  const {items,notes,groups}=plan,ctx=get(),s=ctx.scope;
  const names=groups.flat().map(u=>{
    if(u.glob){
      need(u.path.join("::")==="crate::inherent"&&s.find(u.path)?.owner.id==="rustc_type_ir","inherent methods");
      return "*";
    }
    const b=s.find([u.local]);
    need(u.local===u.path.at(-1)&&(u.local==="debug"||u.local==="instrument"?
      u.path[0]==="tracing"&&s.macro(u.path)?.owner===s.macro([u.local])?.owner:b&&sameBinding(s.find(u.path),b)),
      "universe input "+u.local);
    return u.local;
  });
  const prefix=["debug","instrument","DelayedSet","*","TypeVisitableExt"];
  const rest=["Const","ConstKind","InferCtxtLike","InferTy","Interner","Region","RegionKind","TyKind",
    "TypeFoldable","TypeSuperVisitable","TypeVisitable","TypeVisitor","UniverseIndex"];
  need(names.slice(0,prefix.length).join()===prefix.join()&&names.slice(prefix.length).sort().join()===rest.sort().join(),"visitor imports");
  const a:Capture={},head=notes(items[0].at),front=wrappers(items.slice(0,-4),a,notes);
  const {events,cut,failure}=methods(items.slice(-4),a);
  for(const msg of events)verifyEvent(s,"debug",[msg]);
  distinct([a.maximum,a.infcx,a.cache]);
  distinct([a.getter,a.needs,"constructor","methods","visit_binder","visit_ty","visit_region","visit_const","visit_clauses","visit_error","visit_predicate"]);
  distinct([...front.names,...names.filter(t=>t!=="*"),a.cx,a.I,a.T,a.record,a.inner,a.infcx,a.visitor,a.t,a.place,
    a.infer,a.c,a.r,a.p,a.inf,a.u,a.variable,"k","m","Self","impl","self","max","bool","assert","instrument_ret","InferConst"]);
  const {api,cache}=universeInputs(ctx,a.getter);
  const lines=[...head,
    'import {debug,instrument_ret} from '+JSON.stringify(api),
    'import {DelayedSet} from '+JSON.stringify(cache),
    'import {'+names.slice(4).join(",")+',InferConst,assert,bool,max} from '+JSON.stringify(api),"",...front.code];
  const [inner,record]=items.slice(-4);
  const docs=notes(inner.at+1),hint=notes(inner.at+inner.d.row.indexOf("deeply_resolve_ignoring_regions")+1);
  const body=substitute(`function @inner<@cx extends InferCtxtLike<@I>, @I extends Interner, @T extends TypeFoldable<@I>>(
    @infcx:@cx,@t:@T,@place:bool,@infer:bool,
):UniverseIndex{
    const Self=@record<@cx,@I>(@place,@infer)
    if(!Self.@needs(@t))return UniverseIndex.ROOT
    let @visitor=Self.new(@infcx)
${hint.map(x=>"    "+x+"\n").join("")}    @t=@infcx.deeply_resolve_ignoring_regions(@t)
    @t.visit_with(@visitor)
    return @visitor.@getter()
}
interface @record<@cx extends InferCtxtLike<@I>, @I extends Interner>{
    @maximum:UniverseIndex
    @infcx:@cx
${notes(record.at+record.d.row.indexOf(a.cache)+1).map(x=>"    "+x+"\n").join("")}    @cache:ReturnType<typeof DelayedSet.default<@I["Ty"],${cut}>>
}
function @record<@cx extends InferCtxtLike<@I>,@I extends Interner>(@place:bool,@infer:bool){
    return {
        new(@infcx:@cx){
            let self:@record<@cx,@I>={@infcx,@maximum:UniverseIndex.ROOT,@cache:DelayedSet.default(${cut})}
            return impl(self,@place,@infer)
        },
        @needs<@T extends TypeVisitable<@I>>(@t:@T):bool{
            return instrument_ret("@needs",{@t},()=>(@place&&@t.has_placeholders())||(@infer&&@t.has_infer()))
        }
    }
}
function impl<@cx extends InferCtxtLike<@I>,@I extends Interner>(self:@record<@cx,@I>,@place:bool,@infer:bool){
    const Self=@record<@cx,@I>(@place,@infer)
    const @visitor=new TypeVisitor<@I>({
        @getter(){return self.@maximum},
        visit_ty(@t:@I["Ty"]){
            if(!Self.@needs(@t))return
            if(self.@cache.contains(@t))return
            let k=@t.kind()
            if(k.tag===TyKind.Placeholder&&@place){
                self.@maximum=max(self.@maximum,k.p.universe)
            }else if(k.tag===TyKind.Infer&&k.inf.tag===InferTy.TyVar&&@infer){
                let @inf=k.inf.data
                let @u=self.@infcx.universe_of_ty(@inf).unwrap()
                debug(${events[0]})?.(@inf,@u)
                self.@maximum=max(self.@maximum,@u)
            }else @t.super_visit_with(@visitor)
            assert(self.@cache.insert(@t),${failure},@t)
        },
        visit_const(@c:Const<@I>){
            if(!Self.@needs(@c))return
            let k=@c.kind()
            if(k.tag===ConstKind.Placeholder&&@place){
                self.@maximum=max(self.@maximum,k.p.universe)
            }else if(k.tag===ConstKind.Infer&&k.inf.tag===InferConst.Var&&@infer){
                let @inf=k.inf.data
                let @u=self.@infcx.universe_of_const(@inf).unwrap()
                debug(${events[1]})?.(@inf,@u)
                self.@maximum=max(self.@maximum,@u)
            }else @c.super_visit_with(@visitor)
        },
        visit_region(@r:Region<@I>){
            let k=@r.kind()
            if(k.tag===RegionKind.RePlaceholder&&@place){
                self.@maximum=max(self.@maximum,k.p.universe)
            }else if(k.tag===RegionKind.ReVar&&@infer){
                let m=self.@infcx.shallow_resolve_region_var(k.vid).kind()
                if(m.tag===RegionKind.RePlaceholder&&@place){
                    self.@maximum=max(self.@maximum,m.p.universe)
                }else if(m.tag===RegionKind.ReVar&&@infer){
                    let @variable=m.vid
                    let @u=self.@infcx.universe_of_region(@variable).unwrap()
                    debug(${events[2]})?.(@variable,@u)
                    self.@maximum=max(self.@maximum,@u)
                }
            }
        }
    })
    return @visitor
}`,a);
  return [...lines,...docs,body,...notes(Infinity),""].join("\n");
}
