// Interner data methods over two borrowed slices. Keep the order of
// matching and the lazy iteration boundary of the original Rust closure.
import type {implementationItems} from "./associated-impl-syntax";
import {derivedBindings} from "./derived-bindings";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {decl,formals,members,method} from "./receiver-types";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import type {ResolveUse} from "./use";

function check(condition:unknown,details:string):asserts condition{
  if(!condition)throw SyntaxError("unverified iterator "+details);
}
function contract(b:RecordBinding,...clauses:Row){
  check(b.kind==="trait"&&b.owner.local,b.name);
  const row=decl(b).row;
  for(const clause of clauses){
    const tokens=rustTokens(clause);
    check(row.some((t,i)=>t===tokens[0]&&tokens.every((v,j)=>v===row[i+j])),clause);
  }
}
type Plan=NonNullable<ReturnType<typeof implementationItems>>;
export function derivedZips({items,groups,notes}:Plan,ctx:RecordIndex,resolve:ResolveUse){
  const {scope}=ctx,[{d},eq,impl]=items;
  const uses=groups.flat(),glob=uses.filter(u=>u.glob),alias=uses.filter(u=>u.selfImport);
  check(items.length===3&&d.vis==="pub"&&d.row[d.start]==="struct"&&glob.length===1&&alias.length===1,"record");
  const name=typeName(d.row[d.start+1]),b=scope.find([name]),ns=typeName(alias[0].local);
  check(b&&b.owner===scope&&decl(b).row.join(" ")===d.row.join(" ")&&alias[0].path.join("")==="crate"&&
    scope.find([ns])?.kind==="mod"&&scope.find(glob[0].path)?.kind==="mod","module");
  const direct=groups.map(g=>g.filter(u=>!u.glob&&!u.selfImport)).filter(g=>g.length);
  const env=derivedBindings(ctx,resolve,direct,new Map([[name,b]]));
  const {params,end}=formals(b),[param]=params;
  check(params.length===1&&param.length===3&&param[1]===":"&&d.row[end]==="{","parameter");
  check(!env.attributes(d.attrs,params).has("Eq")&&
    ["Eq","Iterator","FnMut","Some","None","panic","std"].every(n=>scope.prelude(n)),"prelude");
  const I=typeName(param[0]),trait=typeName(param[2]),interner=scope.find([trait]);
  check(interner&&interner.name==="Interner"&&!formals(interner).params.length,"bound");
  const imports:Row=[],types:Row=[];
  for(const group of direct){
    const names:Row=[];
    let spec:string|undefined;
    for(const u of group){
      if(!env.macros.has(u.local)){types.push(u.local);continue;}
      const dep=resolve.deriveType?.(u);
      check(dep&&dep.attribute===env.macros.get(u.local)&&dep.name===scope.find([u.local])?.name&&
        (!spec||dep.spec===spec),"derive");
      spec=dep.spec;
      names.push(dep.name+(dep.name===u.local?"":" as "+u.local));
    }
    if(spec)imports.push("import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
  }
  check(types.length===2&&types.includes(trait)&&uses.filter(u=>!u.glob).every(u=>
    !["Eq","std","panic","Some","None","impl"].includes(u.local)),"imports");
  const region=types.filter(n=>n!==trait)[0],payload=scope.find([region]);
  check(payload?.name==="Region"&&payload.kind==="struct","payload");
  const fields=recordFields(d.row.slice(end+1,-1)),names=[...fields.keys()];
  const field=(assoc:string)=>{
    const f=[...fields.values()].find(f=>f.type.join(" ")===I+" :: "+assoc);
    check(f&&!f.initial&&f.vis==="pub",assoc);
    return typeName(f.name);
  };
  const id=field("LocalOpaqueTyId"),args=field("GenericArgs");
  check(fields.size===2&&[eq,impl].every(({d,kind})=>!d.attrs.length&&!d.vis&&kind==="impl"),"impl");
  const self=name+"<"+I+">",gen="<"+I+" extends "+trait+"<"+I+">>";
  const prefix="impl < "+param.join(" ")+" > ",target=name+" < "+I+" >";
  check(eq.d.row.join(" ")===prefix+"Eq for "+target+" { }"&&
    impl.d.row.slice(0,parametersAt(impl.d.row,1).end+4).join(" ")===prefix+target,"implementation");
  const lines=[...notes(items[0].at),...imports,
    "import { std, "+ns+", "+types.join(", ")+", Eq, Some, None, panic } from "+JSON.stringify(ctx.relative(scope,"imports"))+";","",
    ...d.attrs.map(a=>attributeComment(["#","[",...a,"]"])),
    "export interface "+name+gen+" {",...[...fields.values()].map(f=>'    '+f.name+': '+I+'["'+f.type[2]+'"],'),"}","",
    ...notes(eq.at),"type impl"+gen+" = Eq<"+self+">;","",...notes(impl.at),"export const "+name+" = {"];
  const inherent=(n:string)=>{
    const t=scope.find([n]);
    check(t&&sameBinding(scope.find([...glob[0].path,n]),t)&&sameBinding(interner.owner.find([n]),t),n);
    return t;
  };
  contract(interner,"type GenericArgs: GenericArgs<Self>;","type GenericArg: GenericArg<Self>;",
    "type VariancesOf: Copy + Debug + SliceLike<Item=ty::Variance>;",
    "fn variances_of(self,def_id:Self::DefId)->Self::VariancesOf;",
    "fn mk_args_from_iter<I,T>(self,args:I)->T::Output where I:Iterator<Item=T>,T:CollectAndApply<Self::GenericArg,Self::GenericArgs>;");
  check(decl(interner).row.join(" ").match(/type LocalOpaqueTyId : [^;]*\+ Into < Self :: DefId >/),"id conversion");
  contract(inherent("GenericArgs"),"SliceLike<Item=I::GenericArg>");
  const argTrait=inherent("GenericArg");
  contract(argTrait,"IntoKind<Kind=ty::GenericArgKind<I>>","From<Region<I>>");
  contract(inherent("SliceLike"),"fn iter(self)->Self::IntoIter;");
  const into=scope.find(["IntoKind"]);
  check(into&&sameBinding(argTrait.owner.find(["IntoKind"]),into)&&sameBinding(argTrait.owner.find(["Region"]),payload),"kind");
  contract(into,"fn kind(self)->Self::Kind;");
  const kind=scope.find([ns,"GenericArgKind"]),variance=scope.find([ns,"Variance"]);
  check(kind?.kind==="enum"&&variance?.kind==="enum"&&sameBinding(argTrait.owner.find(["ty","GenericArgKind"]),kind)&&
    sameBinding(interner.owner.find(["ty","Variance"]),variance),"enum");
  const table=variants(decl(kind).row.slice(formals(kind).end+1,-1)),provider=ctx.load(kind.owner);
  check(provider&&provider.includes("export class "+kind.name+"<")&&formals(kind).params.length===1,"enum representation");
  const slots=new Map<string,string>(),units=new Set<string>(),methods=new Set<string>();
  let fold=false,filter=false;
  for(const f of members(impl.d.row,parametersAt(impl.d.row,1).end+4)){
    const m=method(f,false,true);
    check(f.vis==="pub"&&!f.attrs.length&&f.row[f.start]==="fn"&&m?.receiver==="value"&&m.body&&
      !m.generics.length&&!m.predicates.length&&!methods.has(m.name),"iterator method");
    methods.add(typeName(m.name));
    const [cx,fn]=m.params,enumerated=!fn;
    check(cx&&!cx.mutable&&cx.type.join(" ")===I&&m.params.length<=2,"context");
    const params=["self: "+self,typeName(cx.name)+": "+I];
    if(enumerated){
      filter=true;
      check(m.result.join(" ")==="impl Iterator < Item = ( usize , "+I+" :: GenericArg ) >","iterator result");
    }else{
      fold=true;
      const ty=region+" < "+I+" >";
      check(fn.mutable&&fn.type.join(" ")==="impl FnMut ( "+ty+" ) -> "+ty&&m.result.join(" ")==="Self","folder");
      params.push(typeName(fn.name)+": (lt: "+region+"<"+I+">) => "+region+"<"+I+">");
    }
    lines.push("    "+m.name+gen+"("+params.join(", ")+")"+(fn?": "+self:"")+" {");
    const t=new MethodSyntax(m.body),qual=enumerated?["self","."]:[];
    if(fn){
      t.need("let","Self");
      const pattern=parts(t.group("{")).map(p=>p.join(" "));
      check(pattern.length===2&&names.every(k=>pattern.includes(k)),"fields");
      t.need("=","self",";");
      lines.push("        let { "+pattern.map(k=>k===args?k+": initial":k).join(", ")+" } = self;");
    }
    t.need("let");
    const vs=typeName(t.take());
    t.need("=",cx.name,".","variances_of","(",...qual,id,".","into","(",")",")",";");
    lines.push("        let "+vs+" = "+cx.name+".variances_of("+qual.join("")+id+".into());");
    if(fn)t.need("let",args,"=");
    t.need("std","::","iter","::","zip","(",...qual,args,".","iter","(",")",",",vs,".","iter","(",")",")",".");
    if(enumerated)t.need("enumerate","(",")",".","filter_map");
    else t.need("map");
    t.need("(","|","(");
    const index=enumerated?typeName(t.take()):"";
    if(index)t.need(",","(");
    const arg=typeName(t.take());t.need(",");
    const v=typeName(t.take());t.need(")");
    if(index)t.need(")");
    t.need("|","match","(",arg,".","kind","(",")",",",v,")");
    const binders=[cx.name,vs,arg,v,...(fn?[fn.name,id,args,"mapped","initial"]:[index]),"self","kind",ns,"std","Some","None","panic"];
    check(new Set(binders).size===binders.length,"shadowed name");
    lines.push("        "+(fn?"let mapped = ":"return ")+"std.iter.zip("+(fn?"initial":"self."+args)+".iter(), "+vs+".iter())"+
      (fn?".map(":".enumerate().filter_map(")+"("+[index,arg,v].filter(Boolean).join(", ")+") => {","            const kind = "+arg+".kind();");
    let exhaustive=false;
    for(const row of parts(t.group("{"))){
      check(!exhaustive,"unreachable pattern");
      const arm=new MethodSyntax(row),conditions:Row=[];
      let binding="",key="";
      if(arm.accept("_"))exhaustive=true;
      else{
        arm.need("(");
        if(!arm.accept("_")){
          arm.need(ns,"::",kind.name,"::");
          const variant=typeName(arm.take()),entry=table.get(variant);
          key="v"+[...table.keys()].indexOf(variant);
          check(entry?.tuple?.length===1&&entry.tuple[0].join(" ")==="Region < "+formals(kind).params[0][0]+" >"&&
            provider.includes("\n    "+variant+" = "+key+"<Region<"+formals(kind).params[0][0]+">>;"),"payload slot");
          arm.need("(");
          if(!arm.accept("_"))binding=typeName(arm.take());
          arm.need(")");
          if(binding)check(fn&&!binders.includes(binding),"shadowed callback");
          else slots.set(variant,key);
          conditions.push(binding?JSON.stringify(key)+" in kind":ns+"."+kind.name+".is"+variant+"(kind)");
        }
        arm.need(",");
        if(!arm.accept("_")){
          arm.need(ns,"::");
          const name=typeName(arm.take()),unit=scope.variant([ns,name]);
          check(unit&&unit.owner===variance.owner&&unit.name===variance.name&&unit.variant===name,"variance");
          units.add(name);
          conditions.push(v+" === "+ns+"."+name);
        }
        arm.need(")");
        check(conditions.length,"empty pattern");
      }
      arm.need("=>");
      let value:string;
      if(fn){
        if(binding){
          arm.need(fn.name,"(",binding,")",".","into","(",")");
          value=fn.name+"(kind."+key+").into()";
        }else{arm.need(arg);value=arg;}
      }else if(arm.accept("Some")){
        arm.need("(","(",index,",",arg,")",")");value="Some(["+index+", "+arg+"] as const)";
      }else if(arm.accept("None"))value="None";
      else{
        arm.need("panic","!","(");
        const msg=arm.take();
        check(/^"[^"{}\\]*"$/.test(msg),"panic message");arm.need(")");value="panic("+msg+")";
      }
      arm.done();
      lines.push("            "+(conditions.length?"if ("+conditions.join(" && ")+") ":"")+"return "+value+";");
    }
    check(exhaustive,"exhaustive match");
    t.accept(",");t.need(")");
    lines.push("        });");
    if(fn){
      t.need(";","let",args,"=",cx.name,".","mk_args_from_iter","(",args,")",";","Self");
      const result=parts(t.group("{")).map(p=>p.join(" "));
      check(result.length===2&&names.every(k=>result.includes(k)),"record result");
      lines.push("        let "+args+" = "+cx.name+".mk_args_from_iter(mapped);","        return { "+result.join(", ")+" };");
    }
    t.done();
    lines.push("    },");
  }
  check(fold&&filter&&slots.size===1&&units.size,"iterator family");
  const [[variant,key]]=slots,path=ctx.relative(kind.owner),spec=ctx.typeImport(scope,[ns,variance.name]);
  ctx.link(kind.owner);
  const source=JSON.stringify(path.replace(/[^/]+$/,"@$&"));
  ctx.provide(scope,"imports",[
    "export type { Eq } from "+source+";",
    'export { std, Some, None, panic } from "@rc2ts/compat";',
    'import type { Variant } from "@rc2ts/compat";',
    "import type { "+kind.name+" } from "+JSON.stringify(path)+";",
    "import { Variance } from "+JSON.stringify(spec)+";",
    "export const "+ns+" = {",...[...units].map(n=>"    "+n+": Variance."+n+","),
    '    '+kind.name+': { is'+variant+'(kind: object) { return "'+key+'" in kind; } }','} as const;',
    'export type '+region+'<I extends '+trait+'<I>> = import('+source+').Region<I> & { into(): I["GenericArg"] };',
    'type Kind<I extends '+trait+'<I>> = Exclude<Variant<'+kind.name+'<I>>, { '+key+': unknown }> | { '+key+': '+region+'<I> };',
    'interface Slice<T> { iter(): readonly T[] }',
    'interface Arg<I extends '+trait+'<I>> { kind(): Kind<I> }',
    'export interface '+trait+'<I extends '+trait+'<I>> {',
    '    readonly Ty: unknown;',
    '    readonly LocalOpaqueTyId: { into(): unknown };',
    '    readonly GenericArg: Arg<I>;',
    '    readonly GenericArgs: Slice<I["GenericArg"]>;',
    '    variances_of(id: unknown): Slice<Variance>;',
    '    mk_args_from_iter(args: { next(): I["GenericArg"] | null }): I["GenericArgs"];',
    '}',''
  ].join("\n"));
  return [...lines,...notes(Infinity),"};",""].join("\n");
}
