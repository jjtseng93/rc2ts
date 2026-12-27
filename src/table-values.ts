import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {memberName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {TableEntry} from "./table-enum";
import {TraitProjections} from "./trait-projections";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";

// Read each enum constructor against the provider used by other translated
// attribute clients. Unit and tuple payloads remain distinct.
export function tableValues(ctx:RecordIndex,kind:string){
  const {scope}=ctx,b=scope.find([kind]),t=scope.find(["Target"]);
  need(b&&t?.kind==="enum"&&t.name==="Target","unresolved target enum");
  const deps=new TraitProjections(ctx),link=deps.importedEnum(b,t),target=link.model;
  need(target?.layout==="tagged","unsupported constructor layout");
  const types=new Set<string>(),name=t.name;
  function render(tokens:Row){
    const p=new MethodSyntax(tokens);
    p.need(name,"::");const variant=memberName(p.take()),member=target!.members.get(variant);
    need(member&&!member.fields&&member.args.length<=1,"unsupported target variant");
    let code=name+"."+variant;
    if(member.args.length){
      const input=member.args[0].binding;
      need(input&&input.kind==="enum"&&sameBinding(scope.find([input.name]),input),"unresolved tuple type");
      const model=deps.lookup(input).model;
      need(model?.layout==="object","unexpected nested enum representation");
      types.add(input.name);p.need("(",input.name,"::");
      const key=memberName(p.take()),nested=model.members.get(key);
      need(nested&&(!nested.args.length||nested.fields?.length===1&&nested.args[0].name==="bool"),"unexpected target payload");
      let payload=JSON.stringify(key);
      if(nested.fields){
        const [field]=nested.fields;
        p.need("{",field,":");
        const value=p.take();need(value==="true"||value==="false","invalid bool");
        p.need("}");
        payload="{ "+key+": { "+field+": "+value+" } }";
      }
      p.need(")");
      code+="("+payload+" satisfies "+input.name+")";
    }
    p.done();
    return code;
  }
  return {render,publish(){
    deps.publish();
    return "import { "+[...[...types].map(n=>"type "+n),t.name].join(", ")+" } from "+JSON.stringify(link.spec)+";";
  }};
}

export function validateInputs(scope:RecordScope,groups:Use[][],resolve:ResolveUse){
  const names=new Set(["FxIndexMap","DefId","Symbol","sym","kw","PrintAttribute","AssocCtxt","MethodKind","Target"]);
  const derives=new Set(["BlobDecodable","Encodable","StableHash","PrintAttribute"]),macros:Use[]=[];
  const expected=new Set(derives);
  for(const u of groups.flat()){
    const id=u.local,b=scope.find(u.path);
    need(!u.glob&&b&&b.name===id&&u.path.at(-1)===id,"unresolved table import "+id);
    if(b.kind==="macro"&&expected.delete(id)){
      need(resolve.isDerive?.(id,[]),"unverified derive "+id);
      macros.push(u);
    }else need(names.delete(id)&&sameBinding(scope.find([id]),b),"conflicting table import "+id);
  }
  need(!names.size&&!expected.size&&scope.find(["Symbol"])?.symbolType,"missing table inputs");
  need(["Vec","Option","Some","None","Default","Iterator","Copy","Eq","PartialEq","Clone","panic","stringify","concat"]
    .every(id=>scope.prelude(id))&&["str","usize","u32"].every(id=>scope.primitive(id)),"unexpected prelude");
  const map=scope.find(["FxIndexMap"]);
  need(map?.kind==="type"&&map.owner.source().items.get(map.name)?.row.join("")===
    "pubtypeFxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;","unsupported reverse index");
  const id=scope.find(["DefId"]);
  const def=id?.owner.source().items.get("DefId");
  need(id?.kind==="struct"&&def&&def.attrs.some(a=>a.includes("Copy"))&&
    (shape(def.row.slice(def.start),"struct DefId{pub index:DefIndex,pub krate:CrateNum,}")||
     shape(def.row.slice(def.start),"struct DefId{pub krate:CrateNum,pub index:DefIndex,}")),"unsupported definition identity");
  const index=id.owner.orderedIndex?.(["DefIndex"]),krate=id.owner.orderedIndex?.(["CrateNum"]);
  need(index&&krate,"unverified index bounds");
  const printable=scope.find(["PrintAttribute"]),derive=macros.find(u=>u.local==="PrintAttribute")!;
  const source=scope.find(derive.path)?.owner.child("print_attribute")?.source().tokens.join("");
  need(printable?.kind==="trait"&&source?.includes("Fields::Unit=>(quote!{},quote!{__p.word(#string_name)})")&&
    source.includes("letstring_name=name.to_string();")&&source.includes("fnshould_render(&self)->bool{true}")&&
    source.includes("fnprint_attribute(&self,__p:&mutrustc_ast_pretty::pp::Printer){#code}"),"unsupported unit variant printer");
  const imports=resolve({uses:macros,modules:[],derives},[]);
  need(imports.length&&imports.every(line=>line.startsWith("import type { ")),"unverified derive imports");
  return {imports,index:index.max,krate:krate.max};
}

export function requirement(row:TableEntry,arity:string){
  const c=new MethodSyntax(row.requirement);
  c.need(arity,"::");
  const name=c.take();
  if(name==="None"){c.done();return arity+".None";}
  need(name==="Minimum"||name==="Exact","unknown arity requirement");
  c.need("(");
  const n=c.take();need(/^\d+$/.test(n)&&Number.isSafeInteger(Number(n)),"invalid bound");
  c.need(")");c.done();
  return arity+"."+name+"("+Number(n)+")";
}
