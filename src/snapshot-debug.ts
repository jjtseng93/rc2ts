import {parts,type Row} from "./item-syntax";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";

// Generate derived Debug from declaration order. Do not inspect JS property
// order or infer a variant from the expected text.
export function snapshotDebug(owner:RecordScope,imports:Set<string>,record:string){
  const functions:Row=[],seen=new Set<string>();
  function field(type:string,value:string):string{
    if(["bool","u8","u32","usize"].includes(type))return value;
    const option=/^Option<(\w+)>$/.exec(type);
    if(option)return '('+value+'===null?"None":"Some("+'+field(option[1],value)+'+")")';
    ensure(/^\w+$/.test(type));
    if(!seen.has(type))define(type);
    return "$"+type+"("+value+")";
  }
  function fields(name:string,row:Row){
    const fmt=parts(row).map(f=>{
      if(f[0]==="pub")f=f.slice(1);
      ensure(f[1]===":"&&/^\w+$/.test(f[0]));
      return f[0]+': "+'+field(f.slice(2).join(""),"v."+f[0])+'+"';
    });
    ensure(fmt.length);
    return '"'+name+' { '+fmt.join(", ")+' }"';
  }
  function define(id:string){
    const decl=owner.source().items.get(id);
    ensure(decl&&decl.attrs.some(a=>a[0]==="derive"&&a.includes("Debug")));
    const row=decl.row.slice(decl.start);
    ensure(row[1]===id&&row[2]==="{"&&row.at(-1)==="}");
    seen.add(id);
    const body=row.slice(3,-1);
    if(row[0]==="struct"){
      imports.add("type "+id);
      functions.push("function $"+id+"(v:"+id+"):string { return "+fields(id,body)+"; }");
      return;
    }
    ensure(row[0]==="enum");
    const variants=parts(body);
    imports.add(id);
    if(variants.every(v=>v.length===1||v.length===3&&v[1]==="="&&/^\d+$/.test(v[2]))){
      const branches=variants.slice(0,-1).map(v=>"v==="+id+"."+v[0]+"?"+JSON.stringify(v[0])+":");
      functions.push("function $"+id+"(v:"+id+"):string { return "+branches.join("")+JSON.stringify(variants.at(-1)![0])+"; }");
      return;
    }
    const mixed=variants.some(v=>v.length===1),type=mixed?id:id+"Value";
    if(!mixed)imports.add("type "+type);
    const lines=["function $"+id+"(v:"+type+"):string {"];
    const names=variants.map(v=>{ensure(shape(v.slice(0,1),"@name"));return v[0];});
    if(mixed)lines.push('    if(typeof v==="number")return '+JSON.stringify(names)+'[v];');
    // A field guard narrows the payload before its first property read.
    // Equal layouts can share formatting but retain their own Rust name.
    const layouts=new Map<string,{keys:Row;row:Row;tags:Row}>();
    for(const variant of variants){
      if(variant.length===1)continue;
      ensure(variant[1]==="{"&&variant.at(-1)==="}");
      const row=variant.slice(2,-1),key=row.join(" ");
      const entry=layouts.get(key)??{keys:parts(row).map(f=>f[0]),row,tags:[] as Row};
      entry.tags.push(variant[0]);layouts.set(key,entry);
    }
    if([...layouts.values()].some(g=>g.tags.length>1))lines.push("    const name="+JSON.stringify(names)+"[v.tag];");
    while(layouts.size){
      let found=false;
      for(const [key,layout] of layouts){
        const field=layout.keys.find(f=>![...layouts.values()].some(other=>other!==layout&&other.keys.includes(f)));
        if(!field)continue;
        const expr=fields(layout.tags.length===1?layout.tags[0]:'"+name+"',layout.row).replace(/^""\+name/,"name");
        lines.push('    if("'+field+'" in v)return '+expr+";");
        layouts.delete(key);found=true;break;
      }
      ensure(found);
    }
    functions.push(...lines,'    throw Error("invalid enum tag");',"}");
  }
  define(record);
  return functions.join("\n");
}

// Compare the tag and each declared field without exporting mutable payload
// objects to an opaque JavaScript comparator.
export function resultEquality(owner:RecordScope,id:string,actual:string,expected:string){
  const declaration=owner.source().items.get(id);
  ensure(declaration&&declaration.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")));
  const variants=parts(declaration.row.slice(declaration.start+3,-1));
  const lines=[
    "if("+actual+".ok&&"+expected+".ok)return assert_eq("+actual+".value,"+expected+".value);",
    "if(!"+actual+".ok&&!"+expected+".ok){",
    "    const a="+actual+".error,b="+expected+".error;"
  ];
  for(const v of variants){
    ensure(v[1]==="{"&&v.at(-1)==="}");
    const tag=id+"."+v[0];
    lines.push("    if(a.tag==="+tag+"&&b.tag==="+tag+"){");
    for(const f of parts(v.slice(2,-1))){
      ensure(f[1]===":"&&["u32","Option<u32>","char"].includes(f.slice(2).join("")));
      lines.push("        assert_eq(a."+f[0]+",b."+f[0]+");");
    }
    lines.push("        return;","    }");
  }
  return [...lines,"}",'throw Error("different Result variants");'].join("\n");
}
