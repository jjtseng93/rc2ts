// Follow Hash::hash on each field in declaration order. The discriminant
// is a separate write only for a multi-variant enum. Hash is observable
// through any user Hasher, so combining scalar writes changes semantics.
import {ensure} from "./body-inputs";
import type {DataItem} from "./body-derives";
import {derivesInput} from "./body-derive-input";
import {metadataAttribute} from "./item-attributes";
import type {StandardBindings} from "./body-standard-bindings";
import {ident,integer,parameterId,plain,show,type Term} from "./body-values";

export function deriveHash(space:StandardBindings,d:DataItem,target:string,fields:Term[][]){
  const hasher=space.hashes.hasher(),numeric=d.kind==="enum"&&d.cases.every(c=>c.form==="unit");
  ensure(!d.attrs.some(a=>a[0]==="repr"),"Hash requires a checked layout "+d.name);
  const generic=d.params.filter(p=>p.kind==="type").map(parameterId);
  ensure(!generic.includes(hasher)&&!generic.includes("Hash"),"Hash type parameter shadows the runtime");
  const args=["state: "+hasher,...generic.map(p=>"$hash"+p+": "+space.hashes.hasher("Hash")+"<"+p+">")];
  if(d.kind==="enum")args.unshift((numeric?"value":"this")+": "+target);
  let slot=0;
  const active=new Set<DataItem>();
  function field(t:Term,x:string,s="state"):string{
    if(t.borrow)return field(plain(t),x,s);
    if(t.parameter){
      ensure(generic.includes(t.name),"unbound Hash parameter "+t.name);
      return "$hash"+t.name+".hash("+x+", "+s+");";
    }
    if(t.binding){
      const b=t.binding,def=t.def;
      ensure(def&&(def.kind==="struct"||def.kind==="enum")&&def.name===b.name&&!active.has(def)&&
        def.attrs.every(a=>a[0]==="derive"||metadataAttribute(a))&&derivesInput(b.owner,def,"Hash"),
        "unverified input Hash on "+show(t));
      if(def.kind==="enum"){
        ensure(def.cases.length&&def.cases.every(c=>c.form==="unit"),"unsupported external Hash enum "+show(t));
        for(const c of def.cases)space.inputVariant(t,[t.name,c.name]);
        return def.cases.length>1?s+".write_isize("+x+");":"";
      }
      ensure(!b.symbolType&&!b.indexType,"unavailable storage for Hash on "+show(t));
      active.add(def);
      try{
        return def.fields.map(f=>{
          ensure(!f.default&&f.attrs.every(a=>metadataAttribute(a,"member")),"unsupported hash field "+f.name);
          const v=space.field(t,f.name);
          ensure(v.name&&!v.path,"unverified hash field "+f.name);
          return field(v.type,x+"."+v.name,s);
        }).join(" ");
      }finally{active.delete(def);}
    }
    if(t.def){
      const def=t.def;
      ensure((def.kind==="struct"||def.kind==="enum")&&space.derives.get(t.name)?.has("Hash"),
        "unverified Hash implementation for "+show(t));
      if(def.kind==="enum"&&def.cases.every(c=>c.form==="unit"))return ident(t.name)+".hash("+x+", "+s+");";
      const params=[s];
      for(const [i,p] of def.params.entries()){
        if(p.kind!=="type")continue;
        const a=t.args[i],v="$v"+slot++;
        if(a.parameter&&generic.includes(a.name))params.push("$hash"+a.name);
        else if(!a.binding&&!a.def&&(integer(a.name)||["bool","str","String","char"].includes(a.name)))
          params.push(space.hashes.hasher("Hash",true)+"."+(a.word?"usize":a.name==="String"?"str":a.name));
        else params.push("{ hash("+v+", h) { "+field(a,v,"h")+" } }");
      }
      return x+".hash("+params.join(", ")+");";
    }
    const n=t.name;
    if(n==="()")return "";
    if(integer(n))return s+".write_"+(t.word?"usize":n)+"("+x+");";
    if(n==="bool")return s+".write_u8("+x+" ? 1 : 0);";
    if(n==="char")return s+".write_u32("+x+".codePointAt(0)!);";
    if(n==="str"||n==="String")return s+".write_str("+x+");";
    if(n==="tuple")return t.args.map((a,i)=>field(a,x+"["+i+"]",s)).join(" ");
    if(n==="Option"){
      ensure(t.args[0].name!=="Option","nested Option requires a distinct representation");
      return "if ("+x+" === null) "+s+".write_isize(0); else { "+s+".write_isize(1); "+field(t.args[0],x,s)+" }";
    }
    if(n==="Result")return "if ("+x+".ok) { "+s+".write_isize(0); "+field(t.args[0],x+".value",s)+
      " } else { "+s+".write_isize(1); "+field(t.args[1],x+".error",s)+" }";
    if(["Vec","slice","array"].includes(n)){
      const element=t.args[0];
      ensure(!element.parameter&&!element.binding&&!element.container,"unverified Hash::hash_slice on "+show(element));
      const prefix=s+".write_length_prefix("+x+".length); ";
      if(integer(element.name)&&!element.def&&!element.borrow){
        const width=element.name.slice(1);
        ensure(["8","16","32","64"].includes(width),"unsupported hash slice width "+width);
        const ctor=width==="64"?"BigUint64Array":"Uint"+width+"Array";
        ensure(!space.used.has(ctor)&&!space.used.has("Uint8Array"),"shadowed typed array in Hash");
        // Both supported compiler targets have little-endian native arrays.
        const bytes=width==="8"?"new Uint8Array("+x+")":"new Uint8Array(new "+ctor+"("+x+").buffer)";
        return prefix+s+".write("+bytes+");";
      }
      const v="$v"+slot++;
      return prefix+"for (const "+v+" of "+x+") { "+field(element,v,s)+" }";
    }
    throw SyntaxError("missing Hash implementation on "+show(t));
  }
  const body:string[]=[];
  if(numeric){
    if(fields.length>1)body.push("state.write_isize(value);");
  }else{
    if(d.kind==="enum")body.push("switch (this.tag) {");
    for(const [i,row] of fields.entries()){
      const shape=d.kind==="enum"?d.cases[i]:d;
      if(d.kind==="enum"){
        body.push("case "+JSON.stringify(d.cases[i].name)+":");
        if(fields.length>1)body.push("state.write_isize("+i+");");
      }
      for(const [j,type] of row.entries())body.push(field(type,"this."+(shape.form==="tuple"?"_"+j:shape.fields[j].name)));
      if(d.kind==="enum")body.push("return;");
    }
    if(d.kind==="enum")body.push("}");
  }
  return (numeric?"static ":"")+"hash("+args.join(", ")+"): void { "+body.join(" ")+" }";
}
