import {vectorFactories} from "./variant-new";
// Type projection for data enums whose discriminants are examined without
// unpacking the fields. A tuple of one field has a scalar 'data' value;
// multiple fields retain their positions, and named fields keep their names.
import {collections,storageKind} from "./collection-types";
import {parts,parametersAt,type Row} from "./item-syntax";
import {pathAt,recordFields,typeName,variants} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {ProjectionImports} from "./projection-imports";
import {bind,decl,formals,region,types,scalar} from "./receiver-types";
import {groupEnd} from "./rust";
import {metadataAttribute} from "./item-attributes";

type Conditions=Map<string,"tuple"|"record"|"unit">;
export function variantTypes(key:string,helper:string,choices:ReturnType<typeof variants>,text:(field:Row)=>string,
                             conditions?:Conditions,tag="tag",pack?:(name:string,rows:Row[],rendered:string[])=>string|undefined){
  const lines=["export type "+key+" = "+helper+"<{"];
  for(const v of choices.values()){
    if(v.fields?.has(tag)||v.fields&&[...v.fields.values()].some(f=>f.initial||f.vis)||v.tuple?.length===0)
      throw SyntaxError("unsupported variant fields "+v.name);
    conditions?.set(v.name,v.fields?"record":v.tuple?"tuple":"unit");
    const fields=v.tuple?.map(text)??[];
    const packed=v.tuple&&pack?.(v.name,v.tuple,fields);
    const data=v.fields?"{ "+[...v.fields.values()].map(f=>f.name+": "+text(f.type)).join(", ")+" }":
      "["+(packed??fields.join(", "))+"]";
    lines.push("    "+v.name+": "+data+",");
  }
  lines.push("}>;");
  return lines;
}

type VariantReads={units?:boolean;triples?:ReadonlySet<string>;values?:ReadonlyMap<string,ReadonlySet<string>>;tags?:ReadonlySet<string>;list?:RecordBinding;fields?:ReadonlySet<string>};
export function variantMap(ctx:RecordIndex,root:RecordBinding,reads:VariantReads={}) {
  if(root.kind!=="enum"||!root.owner.local)throw SyntaxError("expected a compiler data enum");
  const scope=root.owner,items=scope.source().items;
  const imports=new ProjectionImports(ctx,scope),{compat}=imports,defs=new Map<string,string>();
  const selected=new Set([root.name]);
  const constructors=new Map<string,{source:string;ts:string;parameter:string}>();
  const conditions=new Map<string,"tuple"|"record"|"unit">(),arities=new Map<string,number>();
  function render(row:Row,params:Map<string,unknown>):string{
    const token=row[0];
    if(token==="["&&groupEnd(row,0)===row.length){
      if(row.at(-3)===";")throw SyntaxError("unsupported fixed array payload");
      return render(row.slice(1,-1),params)+"[]";
    }
    if(token==="("&&groupEnd(row,0)===row.length){
      const members=parts(row.slice(1,-1)).map(r=>render(r,params));
      if(members.length===1&&row.at(-2)!==",")return members[0];
      return "["+members.join(", ")+"]";
    }
    if(token==="'"&&row.length===2&&params.has(region(row)))return region(row);
    if(row.length===1&&params.has(token))return token;
    if(row.length===1&&scalar(token)&&scope.primitive(token))return compat(token);
    if(token==="&"&&row[1]==="'"&&params.has(region(row.slice(1)))&&row[3]!=="mut")
      return "Readonly<"+render(row.slice(3),params)+">";
    const {path,end}=pathAt(row),g=parametersAt(row,end);
    if(g.end!==row.length)throw SyntaxError("unsupported enum field "+row.join(" "));
    const name=typeName(path.at(-1)!);
    // A boxed pair is an independent allocation. Keep each component
    // in a typed slot instead of merging both into an array element union.
    const input=g.params[0];
    if(name==="Box"&&path.length===1&&g.params.length===1&&scope.prelude(name)&&
        input[0]==="("&&groupEnd(input,0)===input.length){
      const pair=parts(input.slice(1,-1));
      if(pair.length===2)return compat(name)+"<"+compat("Pair")+types(pair.map(r=>render(r,params)))+">";
    }
    const args=g.params.map(r=>render(r,params));
    if(path.length===1&&["Box","Option","Vec"].includes(name)&&args.length===1&&scope.prelude(name)){
      return compat(name)+types(args);
    }
    const b=scope.find(path);
    if(b&&b.name===reads.list?.name&&b.owner===reads.list.owner&&args.length===1)
      return "ReadonlyArray"+types(args);
    const storage=b&&(!b.owner.local||b.external)?storageKind(b):undefined;
    if(b&&(storage==="ThinVec"||storage==="Arc")&&args.length===1)
      return imports.path(path,b,{spec:collections,name:storage})+types(args);
    if(!b||!["struct","enum","type"].includes(b.kind))throw SyntaxError("unresolved enum field "+path.join("::"));
    if(b.owner!==scope||name!==b.name||path.length!==1||b.indexType||!supported(b))
      return imports.path(path,b)+types(args);
    const formal=formals(b).params;
    if(formal.length!==g.params.length||formal.some((r,i)=>(r[0]==="'")!==(g.params[i][0]==="'")))
      throw SyntaxError("incorrect type arguments for "+name);
    selected.add(name);
    return name+types(args);
  }
  const fieldAttribute=(a:Row)=>["type_foldable(identity)","type_visitable(ignore)"].includes(a.join(""));
  function supported(b:RecordBinding){
    const d=items.get(b.name);
    if(!d||d.vis!=="pub"&&(d.vis||b.kind!=="type")||d.row[formals(b).end]!==(b.kind==="type"?"=":"{"))return false;
    if(b.kind==="struct"&&[...recordFields(d.row.slice(formals(b).end+1,-1),fieldAttribute).values()].some(f=>f.vis!=="pub"))return false;
    return !d.row.includes("as");
  }
  function dataEnum(row:Row){
    if(!selected.has(row[0])||row[1]==="::")return;
    const b=scope.find([row[0]]);
    if(!b||b.kind!=="enum"||b.name!==row[0]||b.owner!==scope)return;
    return [...variants(decl(b).row.slice(formals(b).end+1,-1),fieldAttribute).values()].some(v=>v.tuple||v.fields);
  }
  // Nested tuple variants that combine a numeric discriminant with
  // an object require a separate two-field layout in Bun Native AOT.
  const pairs=new Set<string>();
  for(const name of selected){
    const b=scope.find([name]);
    if(!b||b.owner!==scope||b.name!==typeName(name))throw SyntaxError("unavailable payload declaration "+name);
    const d=decl(b),{row}=d,g=formals(b),params=bind(g.params);
    // Only type shapes are projected. No derived methods are exported.
    if(d.attrs.some(a=>!metadataAttribute(a)&&a[0]!=="derive"&&a.join("")!=="lint::pass_by_value")||
       g.params.some(r=>r.length!==(r[0]==="'"?2:1)))throw SyntaxError("unsupported payload metadata or bounds");
    if(d.vis!=="pub"&&(d.vis||b.kind!=="type")||b.kind!=="type"&&(row[g.end]!=="{"||groupEnd(row,g.end)!==row.length))
      throw SyntaxError("unsupported payload type "+name);
    const text=(type:Row)=>{
      const {attrs,end}=attributes(type);
      if(attrs.some(a=>!["type_foldable(identity)","type_visitable(ignore)"].includes(a.join(""))))
        throw SyntaxError("unsupported tuple metadata");
      return render(type.slice(end),params);
    };
    const key=name+types(g.params.map(region));
    const body=row.slice(g.end+1,-1);
    if(b.kind==="type"){
      if(row[g.end]!=="="||row.at(-1)!==";")throw SyntaxError("unsupported variant type alias");
      defs.set(name,(d.vis?"export ":"")+"type "+key+" = "+text(body)+";");
      continue;
    }
    if(b.kind==="struct"){
      const lines:string[]=[];
      for(const f of recordFields(body,fieldAttribute).values()){
        if(f.vis!=="pub"||f.initial)throw SyntaxError("inaccessible field "+f.name);
        lines.push("    "+f.name+": "+text(f.type)+",");
      }
      defs.set(name,["export interface "+key+" {",...lines,"}"].join("\n"));
      continue;
    }
    const choices=variants(body,fieldAttribute);
    if(![...choices.values()].some(v=>v.fields||v.tuple)){
      if(name===root.name||g.params.length)throw SyntaxError("expected a data enum");
      defs.set(name,"export enum "+name+" { "+[...choices.keys()].join(", ")+" }");
      continue;
    }
    const named=reads.fields?.has(name);
    if(named)for(const v of choices.values()){
      // Field-presence tests must discriminate exactly one variant.
      if(v.fields&&[...v.fields.keys()].some(k=>choices.has(k)))throw SyntaxError("ambiguous payload name");
    }
    const lines=variantTypes(key,compat(named?"VariantCases":"Cases"),choices,text,b.name===root.name?conditions:undefined,"tag",
      (variant,rows,fields)=>{
        if(reads.triples?.has(name+"::"+variant)){
          if(rows.length!==3)throw SyntaxError("expected three tuple fields");
          return compat("EnumTriple")+types(fields);
        }
        if(rows.length!==2||dataEnum(rows[0])!==false||dataEnum(rows[1])!==true)return;
        pairs.add(name+"::"+variant);
        return compat("EnumPair")+types(fields);
      });
    const read=reads.values?.get(name);
    if(b.name===root.name||reads.tags?.has(name)||read){
      if(b.name===root.name)for(const [key,v] of choices)if(v.tuple)arities.set(key,v.tuple.length);
      if(b.name===root.name&&g.params.length===1&&g.params[0][0]==="'"&&
          [...choices.values()].some(v=>v.fields&&[...v.fields.values()].some(f=>f.type[0]==="ThinVec"))){
        for(const [id,fn] of vectorFactories(b,region(g.params[0]),choices))constructors.set(id,fn);
      }
      const keys=[...choices.keys()].filter(k=>!read||read.has(k));
      if(read&&keys.length!==read.size)throw SyntaxError("unknown projected variant");
      lines.push("export const "+name+" = {",...keys.map(k=>{
        const text=JSON.stringify(k);
        if(!reads.units)return "    "+k+": "+text+",";
        const arm=choices.get(k)!;
        if(arm.fields||arm.tuple)throw SyntaxError("expected a unit value "+k);
        return "    "+k+": { tag: "+text+" },";
      }),
        ...b.name===root.name?[...constructors.values()].map(f=>f.ts):[],"} as const;");
    }
    defs.set(name,lines.join("\n"));
  }
  for(const tag of [...reads.tags??[],...reads.values?.keys()??[]])if(!defs.get(tag)?.includes("export const "+tag+" ="))
    throw SyntaxError("unobserved variant dependency "+tag);
  if(!conditions.size)throw SyntaxError("missing data enum");
  const {lines:sources,code}=imports.render();
  for(const [name,d]of items){
    if(!defs.has(name))continue;
    sources.push(d.row.join(" "));
    if(name===root.name)for(const f of constructors.values())sources.push(f.source);
    code.push("",defs.get(name)!);
  }
  return {source:sources.join("\n"),ts:code.join("\n")+"\n",root,conditions,arities,pairs,constructors,declared:new Set(defs.keys())};
}

// A pattern that ignores payloads still has to match the shape, and the
// name must refer to this declaration through its original Rust scope.
export type VariantMap=ReturnType<typeof variantMap>;
export function variantPatterns(scope:RecordScope,model:Pick<VariantMap,"root"|"conditions"|"arities">,row:Row) {
  const found=new Set<string>(),output:{prefix:string;name:string}[]=[];
  let i=0;
  do{
    const {path,end}=pathAt(row,i);
    const choice=scope.variant(path),{root,conditions}=model;
    if(path.length!==2||!choice||choice.owner!==root.owner||choice.name!==root.name||choice.variant!==path[1])
      throw SyntaxError("unresolved variant pattern "+path.join("::"));
    const shape=conditions.get(choice.variant);
    if(!shape||found.has(choice.variant))throw SyntaxError("unavailable or repeated pattern "+choice.variant);
    found.add(choice.variant);
    output.push({prefix:typeName(path[0]),name:choice.variant});
    i=end;
    // Struct-pattern syntax can also ignore all numbered tuple fields.
    // An explicit list of underscores still has to match the tuple arity.
    if(row[i]==="{"&&row[i+1]===".."&&row[i+2]==="}")i+=3;
    else if(shape==="tuple"&&row[i]==="("){
      const next=groupEnd(row,i);
      const args=parts(row.slice(i+1,next-1));
      if(!(args.length===1&&args[0].join("")==="..")&&
        !(args.length===model.arities.get(choice.variant)&&args.every(r=>r.length===1&&r[0]==="_")))
        throw SyntaxError("expected ignored tuple payload");
      i=next;
    }else if(shape!=="unit")throw SyntaxError("expected ignored "+shape+" payload");
    if(i===row.length)break;
    if(row[i++]!=="|")throw SyntaxError("unsupported pattern or guard");
  }while(true);
  return output;
}
