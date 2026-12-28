// Collect records by following two indices, filtering borrowed elements
// with a local function, then pairing each retained value with its owner.
import {ProjectionImports} from "./projection-imports";
import {implementationItems} from "./associated-impl-syntax";
import {collections,sharedVectorView,storageKind} from "./collection-types";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {implementations} from "./receiver-inputs";
import {decl,formals,members} from "./receiver-types";
import {recordFields,variants} from "./record-fields";
import {attributes,type RecordIndex,type RecordBinding} from "./record-index";
import {matchRows,requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {publicField} from "./visitor-body";
import {requireOp as check} from "./visitor-index-ops";
import {substitute} from "./visitor-walker";

function fields(b:RecordBinding){return recordFields(decl(b).row.slice(formals(b).end+1,-1));}
export function choices(b:RecordBinding){
  return variants(decl(b).row.slice(formals(b).end+1,-1),attr=>
    ["type_foldable(identity)","type_visitable(ignore)"].includes(attr.join("")));
}
function derives(b:RecordBinding,marker:string){
  return decl(b).attrs.some(attr=>attr[0]==="derive"&&attr.includes(marker));
}

export function indexedSource(ctx:RecordIndex,a:Capture){
  const {scope}=ctx,body=scope.find([a.ns,a.bodyType]);
  check(body?.kind==="struct"&&body.owner.local&&body.name===a.bodyType,"indexed body");
  const keys=[...implementations(body)].filter(i=>i.trait[0]==="Index");
  check(keys.length===1&&/^(?:core|std)::ops::(?:index::)?Index$/.test(body.owner.find(["Index"])?.external??""),"body index trait");
  const impl=keys[0];
  requireShape(impl.trait,"Index<@index>",a);
  requireShape(impl.row.slice(impl.open),`{
    type Output=@blockType<'@lt>;
    #[inline] fn index(&self,@pos:@index)->&@blockType<'@lt>{&self.@blocks[@pos]}
  }`,a);
  requireShape(publicField(body,a.blocks).type,"@holder<'@lt>",a);
  const holder=binding(body.owner,a.holder,"struct"),index=binding(body.owner,a.index,"struct");
  const derefs=[...implementations(holder)].filter(i=>i.trait.length&&
    /^(?:core|std)::ops::(?:deref::)?Deref$/.test(holder.owner.find(i.trait.filter(t=>t!=="::"))?.external??""));
  check(index.indexType&&derefs.length===1,"indexed block storage");
  const d=derefs[0];
  requireShape(d.row.slice(d.open),`{
    type Target=@slice<@index,@blockType<'@lt>>;
    #[inline] fn deref(&self)->&@slice<@index,@blockType<'@lt>>{&self.@raw}
  }`,a);
  requireShape(fields(holder).get(a.raw)?.type??[],"@vector<@index,@blockType<'@lt>>",a);
  const block=binding(body.owner,a.blockType,"struct");
  check(sharedVectorView(binding(holder.owner,a.vector),binding(holder.owner,a.slice))&&
    sameBinding(holder.owner.find([a.index]),index)&&sameBinding(holder.owner.find([a.blockType]),block),"shared block view");
  requireShape(publicField(block,a.rows).type,"@thin<@rowType<'@lt>>",a);
  const thin=block.owner.find([a.thin]),row=binding(block.owner,a.rowType,"struct");
  check(thin&&storageKind(thin)==="ThinVec"&&sameBinding(scope.find([a.ns,a.rowType]),row),"iterated row type");
  requireShape(publicField(row,a.kind).type,"@tags<'@lt>",a);
  requireShape(publicField(row,a.source).type,"@sourceType",a);
  const tags=binding(row.owner,a.tags,"enum"),source=binding(row.owner,a.sourceType,"struct");
  const span=binding(scope,a.valueType,"struct");
  check(sameBinding(scope.find([a.ns,a.tags]),tags)&&sameBinding(source.owner.find([a.valueType]),span)&&
    derives(span,"Copy")&&publicField(source,a.span).type.join("")===a.valueType,"borrowed copy field");
  return {tags,index};
}

// Only the graph iterator signature is exposed. Its implementation and
// the order and multiplicity of the graph's nodes remain with the caller.
export function enumerated(ctx:RecordIndex,a:Capture,index:RecordBinding){
  const {scope}=ctx,graph=binding(scope,a.graphType,"struct");
  const methods=[...implementations(graph)].filter(i=>!i.trait.length).flatMap(i=>[...members(i.row,i.open)])
    .filter(d=>d.row[d.start]==="fn"&&d.row[d.start+1]===a.enumerate);
  check(methods.length===1&&scope.accessible(graph.owner,methods[0].vis),"graph iterator");
  const {row,start}=methods[0];
  requireShape(row.slice(start,row.indexOf("{",start)),`fn @enumerate(&self,)->impl Iterator<Item=(@keyType,&@nodeType)>`,a);
  const node=binding(graph.owner,a.nodeType,"struct"),ids=fields(node).get(a.ids);
  check(ids&&scope.accessible(node.owner,ids.vis)&&node.owner.prelude("Vec")&&
    sameBinding(node.owner.find([a.index]),index)&&sameBinding(graph.owner.find([a.keyType]),binding(scope,a.keyType))&&
    binding(scope,a.keyType).indexType&&graph.owner.prelude("Iterator"),"node indices");
  requireShape(ids.type,"Vec<@index>",a);
}

function scopedSet(ctx:RecordIndex,a:Capture,key:RecordBinding){
  const {scope}=ctx,info=binding(scope,a.infoType,"struct"),field=fields(info).get(a.set);
  check(field&&scope.accessible(info.owner,field.vis),"ignored keys");
  requireShape(field.type,"@hashSet<@idType>",a);
  const set=info.owner.find([a.hashSet]);
  check((set?.hashSet||set?.external==="rustc_hash::FxHashSet")&&sameBinding(info.owner.find([a.idType]),key),"key set type");
  scopedEquality(key,a);
}
export function scopedEquality(key:RecordBinding,a:Capture){
  const owner=binding(key.owner,"OwnerId","struct"),id=binding(owner.owner,"LocalDefId","struct");
  for(const [type,layout] of [[key,"{pub owner:OwnerId,pub local_id:ItemLocalId,}"],
    [owner,"{pub def_id:LocalDefId,}"],[id,"{pub local_def_index:DefIndex,}"]] as const){
    check(derives(type,"PartialEq")&&derives(type,"Eq")&&derives(type,"Hash"),"key equality");
    requireShape(decl(type).row.slice(formals(type).end),layout,a);
  }
  check(binding(key.owner,"ItemLocalId").indexType&&binding(id.owner,"DefIndex").indexType,"scoped index equality");
}

function nestedFilter(ctx:RecordIndex,a:Capture,tags:RecordBinding,arms:NonNullable<ReturnType<typeof matchRows>>){
  const {scope}=ctx,entries=choices(tags),outer=entries.get(a.outer);
  check(outer?.tuple?.length===1,"tuple payload");
  const meta=attributes(outer.tuple[0]);
  check(meta.attrs.every(t=>["type_foldable(identity)","type_visitable(ignore)"].includes(t.join(""))),"tuple metadata");
  requireShape(outer.tuple[0].slice(meta.end),"@middle",a);
  const middle=binding(scope,a.middle,"enum"),points=binding(scope,a.points,"enum");
  check(sameBinding(tags.owner.find([a.middle]),middle)&&sameBinding(middle.owner.find([a.points]),points),"nested enum identity");
  const cases=choices(middle),fields=cases.get(a.inner)?.fields;
  check(fields?.size===2&&fields.get(a.point)?.type.join("")===a.points,"record payload");
  requireShape(fields.get(a.id)?.type??[],"@idType",a);
  scopedSet(ctx,a,binding(middle.owner,a.idType,"struct"));
  const variants=choices(points),seen=new Set<string>(),lines:string[]=[];
  for(const arm of arms){
    const skip=arm.expr.join("")==="returnNone";
    check(skip||!arm.expr.length,"filter match action");
    let rest=arm.pattern;
    while(rest.length){
      const i=rest.indexOf("|"),prefix=rest.slice(0,i<0?rest.length:i);
      const name=prefix[2],v=variants.get(name);
      check(v&&!v.tuple&&!seen.has(name),"unresolved or repeated filter pattern");
      requireShape(prefix,v.fields?"@points::@name{..}":"@points::@name",{points:a.points,name});
      seen.add(name);
      lines.push('        case "'+name+'":'+(i<0?(skip?" return None;":" break;"):""));
      if(i<0)break;
      rest=rest.slice(i+1);
    }
  }
  check(seen.size===variants.size,"non-exhaustive filter");
  // Unexamined data is not needed by this input view. Keep every tag,
  // including unit variants and the possibility of other nested payloads.
  const tagsExcept=(map:Map<string,unknown>,name:string)=>[...map.keys()].filter(k=>k!==name).map(k=>JSON.stringify(k)).join(" | ")||"never";
  const code=(s:string)=>substitute(s,a);
  const use=new ProjectionImports(ctx,scope);
  const span=ctx.typeImport(scope,use.route(a.valueType),true),graph=binding(scope,a.graphType).owner;
  const key=ctx.typeImport(graph,new ProjectionImports(ctx,graph).route(a.keyType),true);
  const input=ctx.inputs(scope,[
    'export type { '+a.keyType+' } from "'+key+'";',
    'import type { '+a.keyType+' } from "'+key+'";',
    'export type { '+a.valueType+' } from "'+span+'";',
    'import type { '+a.valueType+' } from "'+span+'";',
    code('export type @points = { tag: ')+tagsExcept(variants,"")+' };',
    code('export type @middle = { tag: "@inner", @inner: { @point: @points, @id: import("')+collections+'").ScopedKey } } | { tag: '+tagsExcept(cases,a.inner)+' };',
    code('type @tags<$@life> = { tag: "@outer", @outer: @middle } | { tag: ')+tagsExcept(entries,a.outer)+code(', @outer?: never };'),
    code('export type @rowType<$@life> = { @kind: @tags<$@life>, @source: { @span: @valueType } };'),
    code('export type @bodyType<$@life> = { @blocks: { @rows: import("')+collections+code('").ScanRows<@rowType<$@life>> }[] };'),
    code('export type @infoType = { @set: import("')+collections+'").ScopedSet };',
    code('export type @graphType = { @enumerate(): Iterable<[@keyType, { @ids: number[] }]> };'),""
  ].join("\n"));
  return {input,lines};
}

export function filteredRecords(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("filter_map")||!tokens.includes("extend")||!tokens.includes("contains"))return;
  const plan=implementationItems(tokens,["struct","fn"],false);
  if(!plan||plan.items.length!==3)return;
  const [record,collect,filter]=plan.items,a:Capture=Object.create(null);
  const first=collect.d.row.slice(collect.d.start),second=filter.d.row.slice(filter.d.start);
  if(record.d.vis!=="crate"||collect.d.vis!=="crate"||filter.d.vis||collect.d.attrs.length||filter.d.attrs.length||
    record.d.attrs.some(r=>r.join("")!=="derive(Debug)")||
    !shape(record.d.row.slice(record.d.start),"struct @out{pub(crate)@value:@valueType,pub(crate)@key:@keyType,}",a)||
    !shape(first,`fn @collect<'@life>(@body:&@ns::@bodyType<'@life>,@info:&@infoType,@graph:&@graphType,)->Vec<@out>{
      let mut @result=vec![];
      for (@key,@node) in @graph.@enumerate(){
        for &@block in &@node.@ids{
          let @iter=@body[@block].@rows.iter();
          @result.extend(@iter.filter_map(|@item|@filter(@info,@item)).map(|@value:@valueType|@out{@value,@key}),);
        }
      }
      @result
    }`,a))return;
  const open=second.indexOf("match");
  if(open<0||second[open+2]!=="{")return;
  const end=groupEnd(second,open+2);
  if(!shape(second.slice(0,open+2),`fn @filter<'@life>(@info:&@infoType,@row:&@ns::@rowType<'@life>,)->Option<@valueType>{
    let @ns::@tags::@outer(@middle::@inner{@point,@id})=@row.@kind else{return None;};
    match @point`,a)||!shape(second.slice(end),`
      if @info.@set.contains(&@id){return None;}
      Some(@row.@source.@span)
    }`,a))return;
  const arms=matchRows(second.slice(open,end),2,true);
  if(!arms?.length)return;
  a.points=arms[0].pattern[0];
  const ctx=get(),{scope}=ctx;
  const imports=new Set([a.ns,a.middle,a.points,a.valueType,a.keyType,a.graphType,a.infoType]);
  check(plan.groups.flat().every(u=>!u.glob&&!u.selfImport&&imports.delete(u.local))&&!imports.size&&
    ["Option","None","Some","Vec","vec"].every(k=>scope.prelude(k)),"filter imports");
  const macro=scope.macro(["vec"]);
  check(!macro||macro.owner.id==="alloc::macros","shadowed vector construction");
  const {tags,index}=indexedSource(ctx,a);
  enumerated(ctx,a,index);
  const {input,lines}=nestedFilter(ctx,a,tags,arms);
  const code=(text:string)=>substitute(text,a);
  const comments=(pos:number,width=0)=>plan.notes(pos).map(line=>" ".repeat(width)+line);
  const at=(word:string)=>collect.at+collect.d.start+first.indexOf(word)+1;
  const before=(word:string)=>filter.at+filter.d.start+second.indexOf(word)+1;
  const out=[
    code('import * as @ns from ')+JSON.stringify(input)+';',
    code('import { @middle, @points, @valueType, @keyType, @graphType, @infoType } from ')+JSON.stringify(input)+';',
    'import { AppendVec as Vec, Option, None, Some } from "@rc2ts/compat";',"",
    ...comments(record.at+1),code(`export type @out = {`),
    ...comments(collect.at,4),code(`    @value: @valueType,
    @key: @keyType,
}`),"",
    ...comments(at("fn")),code(`export function @collect<$@life>(
    @body: @ns.@bodyType<$@life>,
    @info: @infoType,
    @graph: @graphType,
): Vec<@out> {
    let @result = new Vec<@out>();`),"",
    ...comments(at("for"),4),code("    for (let [@key, @node] of @graph.@enumerate()) {"),
    ...comments(at(a.block),8),code(`        for (let @block of @node.@ids) {
            let @iter = @body.@blocks[@block >>> 0].@rows.iter();
            @result.extend(
                @iter
                    .filter_map(@item => @filter(@info, @item))
                    .map((@value: @valueType) => ({ @value, @key })),
            );
        }
    }
    return @result;
}`),"",
    ...comments(before("fn")),code(`function @filter<$@life>(
    @info: @infoType,
    @row: @ns.@rowType<$@life>,
): Option<@valueType> {
    let { @outer } = @row.@kind;
    if (!@outer || !("@inner" in @outer)) return None;
    let { @point, @id } = @outer.@inner;
    switch (@point.tag) {`)
  ];
  for(const line of lines){
    const name=line.split('"')[1];
    out.push(...comments(before(name),8),line);
  }
  out.push(...comments(Infinity,4),code(`    }
    if (@info.@set.contains(@id)) {
        return None;
    }
    return Some(@row.@source.@span);
}`),"");
  return out.join("\n");
}
