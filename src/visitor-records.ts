// Resolve records where the iterator and the default methods read them.
// Keep unrelated inputs nominal through the normal grouped type imports.
import {collections} from "./collection-types";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {ProjectionImports} from "./projection-imports";
import {decl,formals,members,types} from "./receiver-types";
import {indent} from "./record-code";
import {pathAt,recordFields,typeName,variants} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";
import {typeAlias,type VisitorSchema} from "./visitor-schema";
import {layout} from "./visitor-patterns";
import {substitute} from "./visitor-walker";

// A newtype index can declare its own zero-valued sentinel. The named
// item and the index must come from the same Rust declaration.
export function indexOrigin(root:RecordScope,id:string){
  const b=binding(root,id,"struct"),tokens=root.source().tokens;
  if(!b.indexType||b.owner!==root)throw SyntaxError("unresolved origin index");
  for(let i=0;i<tokens.length-8;i++){
    if(tokens[i]!=="pub"||tokens[i+1]!=="struct"||tokens[i+2]!==id||tokens[i+3]!=="{")continue;
    const row=tokens.slice(i,groupEnd(tokens,i+3)),candidate=shape(row,"pub struct @id{const @name=0;}",{id});
    if(!candidate||binding(root,candidate.name,"const").owner!==root)continue;
    return {name:candidate.name,source:row.join(" "),ts:"export const "+typeName(candidate.name)+" = 0 as "+typeName(id)+";"};
  }
}

function startLocation(root:RecordScope,a:Capture){
  const location=binding(root,a.location,"struct");
  for(const {row,start} of root.source().implementations){
    if(row[start+1]!==location.name||row[start+2]!=="{")continue;
    for(const d of members(row,start+2)){
      if(d.vis!=="pub"||d.row[d.start]!=="const"||d.row[d.start+1]!==a.start)continue;
      requireShape(d.row.slice(d.start),
        "const @start:@location=@location{@block:@first,@position:0};",a);
      const fields=recordFields(decl(location).row.slice(formals(location).end+1,-1));
      const key=fields.get(a.block),position=fields.get(a.position);
      if(fields.size!==2||key?.vis!=="pub"||position?.vis!=="pub"||position.type.join("")!=="usize"||key.type.length!==1)
        throw SyntaxError("expected an indexed starting position");
      const origin=indexOrigin(root,key.type[0]);
      if(!origin||origin.name!==a.first)throw SyntaxError("invalid starting index");
      return {source:origin.source+"\nimpl "+location.name+" { "+d.row.join(" ")+" }",
        ts:origin.ts+"\n"+substitute(`export const @location = {
    @start: { @block: @first, @position: 0 },
};`,a)};
    }
  }
  throw SyntaxError("unverified starting location");
}

// A projected place is immutable. A prefix must omit the current
// projection element, including when traversing the elements in reverse.
function prefixes(root:RecordScope,a:Capture){
  const owner=binding(root,a.reference,"struct").owner;
  const methods=new Map<string,Row>();
  for(const {row,start} of owner.source().implementations){
    const open=row.indexOf("{",start);
    const h=shape(row.slice(start,open),"impl<'@life> @type<'@life>",{life:a.life});
    if(!h||![a.place,a.reference].includes(h.type))continue;
    const name=h.type===a.place?a.ref:a.iterate;
    for(const d of members(row,open)){
      if(d.vis!=="pub"||d.row[d.start]!=="fn"||d.row[d.start+1]!==name)continue;
      if(methods.has(name))throw SyntaxError("ambiguous place conversion");
      methods.set(name,d.row.slice(d.start));
    }
  }
  const ref=methods.get(a.ref)??[],iterate=methods.get(a.iterate)??[];
  requireShape(ref,"fn @ref(&self)->@reference<'@life>{@reference{@base:self.@base,@projection:self.@projection}}",a);
  requireShape(iterate,`fn @iterate(self,)->impl Iterator<Item=(@reference<'@life>,@placeElement<'@life>)>+DoubleEndedIterator{
      self.@projection.iter().enumerate().map(move |(@i,@proj)|{
        let @prefix=@reference{@base:self.@base,@projection:&self.@projection[..@i]};
        (@prefix,*@proj)
      })
    }`,a);
  const source="impl<'"+a.life+"> "+a.place+"<'"+a.life+"> { pub "+ref.join(" ")+" }\n"+
    "impl<'"+a.life+"> "+a.reference+"<'"+a.life+"> { pub "+iterate.join(" ")+" }";
  const ts=substitute(`function @ref<$@life>(self: @place<$@life>): @reference<$@life> {
    return { @base: self.@base, @projection: self.@projection };
}

function @iterate<$@life>(self: @reference<$@life>, @i: usize): [@reference<$@life>, @placeElement<$@life>] {
    let @proj = self.@projection[@i >>> 0];
    let @prefix = { @base: self.@base, @projection: self.@projection.slice(0, @i) };
    return [@prefix, @proj];
}`,a);
  return {source,ts};
}

export function visitorRecords(ctx:RecordIndex,root:RecordScope,a:Capture,schema:VisitorSchema,extend?:(imports:ProjectionImports)=>{source:string;ts:string},providers?:ReadonlyMap<string,string>,extras?:{fields:Map<string,Row>;suffix:Map<string,string>}){
  const {defs}=schema,body=defs.get(a.bodyType)!;
  const imports=new ProjectionImports(ctx,root);
  const source:Row=[],code:Row=[];
  const external=new Map<string,RecordBinding>();
  const start=startLocation(root,a),prefix=prefixes(root,a);
  const visible=new Set<string>();
  for(const row of root.source().uses){
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)===row.length)for(const u of d.uses)if(!u.glob)visible.add(u.local);
  }
  const field=(id:string,key:string)=>{
    const b=defs.get(id);
    if(!b)throw SyntaxError("missing visitor receiver "+id);
    const value=recordFields(decl(b).row.slice(formals(b).end+1,-1)).get(key);
    if(value?.vis!=="pub")throw SyntaxError("missing public field "+key);
    return value;
  };
  for(const id of [a.reference,a.place]){
    requireShape(field(id,a.base).type,"@index",a);
    requireShape(field(id,a.projection).type,id===a.place?"&'@life @list<@placeElement<'@life>>":"&'@life [@placeElement<'@life>]",a);
  }
  imports.path([a.vector],binding(root,a.vector,"struct"),{spec:collections,name:extend?"IndexView":"Indexed"});
  imports.add("Vec",collections,"OwnedVec");
  const qualified=new Map<string,RecordBinding>();
  function read(owner:RecordScope,row:Row,params:Set<string>):string{
    if(row[0]==="&"){
      const r=row.slice(3);
      if(row[1]!=="'"||row[2]!==a.life)throw SyntaxError("unexpected visitor borrow");
      if(r[0]==="[")return "readonly "+read(owner,r.slice(1,-1),params)+"[]";
      const list=owner.find([r[0]]);
      if(!list||r[0]!==a.list||!sameBinding(root.find([a.list]),list))
        throw SyntaxError("unverified projection list");
      return "readonly "+read(owner,r.slice(2,-1),params)+"[]";
    }
    if(row[0]==="'")return "$"+row[1];
    if(row.length===1&&params.has(row[0]))return row[0];
    const x=pathAt(row),g=parametersAt(row,x.end),name=x.path[0];
    if(!name||g.end!==row.length)throw SyntaxError("invalid visitor type");
    const args=types(g.params.map(r=>read(owner,r,params)));
    if(x.path.length===1){
      if(["u16","u64","bool","usize"].includes(name)&&owner.primitive(name))return imports.compat(name);
      if(name==="Vec"&&owner.prelude(name)&&row[2]===a.placeElement)return args.slice(1,-1)+"[]";
      if(["Vec","Box","Option"].includes(name)&&owner.prelude(name))
        return (name==="Vec"?name:imports.compat(name))+args;
    }
    const b=owner.find(x.path);
    if(!b?.owner.local)throw SyntaxError("unknown visitor field "+x.path.join("::"));
    if(!sameBinding(root.find(x.path),b))throw SyntaxError("rebound visitor field "+name);
    if(x.path.length===2){
      const id=typeAlias(x.path),[namespace,member]=x.path;
      const full=[...imports.route(namespace),member];
      if(!sameBinding(root.find(full),b))throw SyntaxError("unverified visitor qualification");
      imports.add(id,ctx.typeImport(root,full,true),member);
      qualified.set(id,b);
      return id+args;
    }
    if(x.path.length!==1)throw SyntaxError("unsupported qualified field");
    if(!defs.has(name)&&name!==a.vector){
      if(visible.has(name))imports.path([name],b);
      else external.set(name,b);
    }
    return typeName(name)+args;
  }
  for(const b of defs.values()){
    const d=decl(b),{params,end}=formals(b);
    const vars=new Set(params.map(r=>r[0])),id=b.name+types(params.map(p=>p[0]==="'"?"$"+p[1]:p[0]));
    let row=d.row;
    if(b===body){
      if(extend)continue;
      if(!shape(row.slice(d.start,end),"struct @bodyType<'@life>",{...a}))throw SyntaxError("unexpected input type");
      const raw=parts(row.slice(end+1,-1)).filter(f=>f[0]==="pub"&&[a.declarations,a.sequence].includes(f[1]));
      row=[...row.slice(0,end+1),...raw.flatMap(f=>[...f,","]),"}"];
      if(raw.length!==2)throw SyntaxError("incomplete traversal input");
    }
    source.push(row.join(" "));
    const ty=(r:Row)=>read(b.owner,r,vars);
    if(b.kind==="type"){
      code.push("export type "+id+" = "+ty(row.slice(end+1,-1))+";");
      continue;
    }
    const fields=row.slice(end+1,-1);
    if(b.kind==="struct"){
      const members=[...recordFields(fields).values()].map(f=>{
        if(f.vis!=="pub")throw SyntaxError("private visitor field");
        return f.name+": "+ty(f.type)+",";
      });
      members.push(...extras?.fields.get(b.name)??[]);
      code.push("export interface "+id+" {\n"+indent(members.join("\n"))+"\n}");
    }else{
      const options=variants(fields),members=[...options.values()].map(v=>{
        const value=v.fields?"{ "+[...v.fields.values()].map(f=>f.name+": "+ty(f.type)).join(", ")+" }":
          "["+(v.tuple??[]).map(ty).join(", ")+"]";
        return v.name+": "+value+",";
      });
      const storage=layout(options);
      if(storage==="NamedCases")imports.add(storage,collections);
      else imports.compat(storage);
      code.push("export type "+id+" = "+storage+"<{\n"+indent(members.join("\n"))+"\n}>"+(extras?.suffix.get(b.name)??"")+";");
    }
    if(b.name===a.location){source.push(start.source);code.push(start.ts);}
  }
  const origin=indexOrigin(root,a.index);
  if(origin){source.push(origin.source);code.push(origin.ts);}
  // These public globs select definitions merged into the view. Check
  // visibility and target, but never score them as separate re-exports.
  const routes=new ProjectionImports(ctx,root);
  for(const b of [...defs.values(),...external.values()])if(b.owner!==root)routes.glob(b.name,b);
  for(const name of external.keys()){
    const path=["crate",...root.id.split("::").slice(1),name];
    if(!sameBinding(root.find(path),external.get(name)!))throw SyntaxError("unverified input "+name);
    imports.add(name,providers?.get(name)??ctx.typeImport(root,path,true));
  }
  if(extend){
    const extra=extend(imports);
    source.push(extra.source);
    code.push(extra.ts);
  }
  const {lines,code:header}=imports.render();
  const exposed=[...schema.imports.keys()].filter(id=>!defs.has(id));
  if(exposed.some(id=>!visible.has(id)&&!external.has(id)&&!qualified.has(id)))
    throw SyntaxError("unavailable visitor signature import");
  const reexport="export type { "+exposed.join(", ")+" };";
  return {prefix,source:[...lines,...source].join("\n"),
    ts:[header.join("\n"),reexport,...code].join("\n\n")+"\n"};
}
