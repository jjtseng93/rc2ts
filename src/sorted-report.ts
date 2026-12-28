// Ordered reports over a borrowed indexed context. Formatting and writes
// stay interleaved so the first I/O failure terminates the same traversal.
import {implementationItems} from "./associated-impl-syntax";
import {bind,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {entries,inputMethod,same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Use} from "./use";

function inputs(ctx:RecordIndex,a:Captures,uses:Use[]){
  const {scope}=ctx,code=(s:string)=>print(a,s);
  const names=new Set(["io","Write",a.cx[0],a.originType[0],a.context[0],a.row[0],a.position[0]]);
  for(const u of uses){
    const b=scope.find([u.local]);
    need(b&&!u.glob&&u.local===u.path.at(-1)&&names.delete(u.local),"report import "+u.local);
    same(scope,u.path.join("::"),b);
  }
  need(!names.size&&scope.find(["io"])?.external==="std::io"&&["std::io::Write","core::io::write::Write"].includes(scope.find(["Write"])?.external??"")&&
    ["writeln","format","Ok","Vec"].every(k=>scope.prelude(k))&&scope.primitive("usize"),"I/O prelude");
  const owner=binding(scope,a.context[0],"struct"),s=owner.owner;
  const head="impl<'tcx>RegionInferenceContextInner<'tcx>";
  signature(s,code(`impl<'tcx>Deref for @context<'tcx>{
    type Target=RegionInferenceContextInner<'tcx>;fn deref(&self)->&Self::Target{&self.inner}
  }`));
  signature(s,code("pub(crate) @definitions:Frozen<IndexVec<RegionVid,RegionDefinition<'tcx>>>,"));
  signature(s,code("pub(crate) @edges:Frozen<OutlivesConstraintSet<'tcx>>,"));
  signature(s,code("pub(super) @sccs:ConstraintSccs,"));
  signature(s,code("pub(crate) @relations:Frozen<UniversalRegionRelations<'tcx>>,"));
  for(const pat of [
    "fn @regions(&self)->impl Iterator<Item=RegionVid>+'tcx",
    "fn @universal(&self)->&UniversalRegions<'tcx>",
    "fn @max(&self,scc:ConstraintSccIndex)->UniverseIndex",
    "fn @display(&self,r:RegionVid)->String",
    "fn @live(&self)->&LivenessValues",
  ])inputMethod(ctx,s,head,code(pat));
  const index=binding(s,"RegionVid","struct"),universe=binding(s,"UniverseIndex","struct");
  need(index.indexType&&universe.indexType,"region indices");
  signature(index.owner,`#[orderable]#[debug_format="'?{}"]#[gate_rustc_only]#[stable_hash]pub struct RegionVid{}`);
  signature(universe.owner,`#[debug_format="U{}"]#[gate_rustc_only]pub struct UniverseIndex{}`);
  const scc=binding(s,"ConstraintSccs","type").owner;
  signature(scc,"pub(crate) type ConstraintSccs=Sccs<RegionVid,ConstraintSccIndex>;");
  signature(binding(scc,"Sccs","struct").owner,code("pub fn @scc(&self,r:N)->S{"));
  const def=binding(s,"RegionDefinition","struct").owner,origin=binding(scope,a.originType[0],"enum");
  signature(def,code("pub(crate) @origin:@originType<'tcx>,"));
  same(def,origin.name,origin);
  const tag=entries(origin).get(a.free[0]);
  need(tag&&!tag.tuple&&!tag.fields,"free category");
  const universal=binding(s,"UniversalRegions","struct").owner;
  signature(universal,code("pub(crate) fn @classify(&self,r:RegionVid)->Option<RegionClassification>{"));
  const classes=binding(universal,"RegionClassification","enum");
  need(decl(classes).attrs.some(r=>r.includes("Debug")),"category display");
  const options=[...entries(classes)].map(([name,v])=>{
    need(!v.fields&&!v.tuple,"category payload");return JSON.stringify(name);
  }).join(" | ");
  signature(binding(s,"UniversalRegionRelations","struct").owner,code("pub(crate) fn @lower(&self,fr1:RegionVid)->Vec<RegionVid>{"));
  signature(binding(s,"LivenessValues","struct").owner,code("pub(crate) fn @pretty(&self,region:RegionVid)->String{"));

  const row=binding(scope,a.row[0],"struct"),m=row.owner,location=binding(scope,a.position[0],"enum");
  same(s,row.name,row);same(m,index.name,index);same(m,location.name,location);
  signature(m,code("pub(crate) fn @outlives(&self,)->&IndexSlice<OutlivesConstraintIndex,@row<'tcx>>{"));
  for(const part of ["@sup:RegionVid","@sub:RegionVid","@locations:@position","@span:Span","@category:ConstraintCategory<'tcx>"])
    signature(m,"pub "+code(part)+",");
  need(decl(binding(m,"ConstraintCategory","enum")).attrs.some(r=>r.includes("Debug")),"category debug");
  const span=binding(m,"Span","struct");
  signature(span.owner.parent?.(),"impl fmt::Debug for Span{");
  signature(location.owner,code("pub enum @position{@all(Span),@single(Location),}"));
  same(location.owner,"Span",span);
  signature(binding(location.owner,"Location","struct").owner,"impl fmt::Debug for Location{");

  const ty=binding(scope,a.cx[0],"struct").owner;
  signature(ty,code("pub @session:&'tcx Session,"));
  const session=binding(ty,"Session","struct").owner;
  signature(session,code("pub fn @source(&self)->&SourceMap{"));
  signature(binding(session,"SourceMap","struct").owner,code("pub fn @diagnostic(&self,sp:Span)->String{"));
  ctx.provide(scope,"imports",`import type { ReportSlice } from "@rc2ts/collections";
export { io, type Write, Ok, ReportSlice, formatDebug as format, writeDebug as writeln, debugList } from "@rc2ts/collections";
export { type usize, Option } from "@rc2ts/compat";
`+variantTags(origin.owner,origin.name)+variantTags(location.owner,location.name)+code(`
interface Debug { debug(): string }
export interface Span extends Debug {}
export interface @row<@life> {
    @sup: number; @sub: number;
    @locations: { tag: @position.@all; data: Span } | { tag: @position.@single; data: Debug };
    @category: Debug; @span: Span;
}
export interface Input<@life> {
    @regions(): Iterable<number>;
    @definitions: readonly { @origin: { tag: @originType } }[];
    @universal(): { @classify(r: number): ${options} | null };
    @relations: { @lower(r: number): readonly number[] };
    @sccs: { @scc(r: number): number };
    @max(scc: number): number;
    @display(r: number): string;
    @live(): { @pretty(r: number): string };
    @edges: { @outlives(): ReportSlice<@row<@life>> };
}
export interface @cx<@life> {
    @session: { @source(): { @diagnostic(span: Span): string } };
}
`));
}

export function sortedReport(tokens:Row,get:()=>RecordIndex){
  if(!["writeln","format","sort_by_key","collect","Write","FnMut"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["const","impl"]);
  if(!plan||plan.items.length!==2)return;
  const capture=bind(plan.items.flatMap(x=>x.d.row),`
    const @width:usize=@@cols;
    impl<'@life>@context<'@life>{
      pub(crate) fn @dump(&self,@tcx:@cx<'@life>,@out:&mut dyn Write)->io::Result<()>{
        writeln!(@out,@@header)?;
        for @region in self.@regions(){
          if let @originType::@free=self.@definitions[@region].@origin{
            let @class=self.@universal().@classify(@region).unwrap();
            let @list=self.@relations.@lower(@region);
            writeln!(@out,@@mapFmt,
              @r=@region,@rw=@width,@c=@class,@cw=@@classWidth,@ob=@list
            )?;
          }
        }
        writeln!(@out,@@separator)?;
        writeln!(@out,@@values)?;
        for @region in self.@regions(){
          writeln!(@out,@@valFmt,@r=@region,@rw=@width,
            @ui=self.@max(self.@sccs.@scc(@region)),@v=self.@display(@region),)?;
        }
        writeln!(@out,@@separator)?;
        writeln!(@out,@@last)?;
        self.@each(@tcx,&mut |@msg|writeln!(@out,@@line))?;
        Ok(())
      }
      fn @each(&self,@tcx:@cx<'@life>,@send:&mut dyn FnMut(&str)->io::Result<()>,)->io::Result<()>{
        for @region in self.@definitions.indices(){
          let @value=self.@live().@pretty(@region);
          if @value!=@@empty{@send(&format!(@@liveFmt))?;}
        }
        let mut @constraints:Vec<_>=self.@edges.@outlives().iter().collect();
        @constraints.sort_by_key(|@key|(@key.@sup,@key.@sub));
        for @item in &@constraints{
          let @row{@sup,@sub,@locations,@category,@span,..}=@item;
          let (@name,@arg)=match @locations{
            @position::@all(@span)=>{(@@allName,@tcx.@session.@source().@diagnostic(*@span))}
            @position::@single(@loc)=>(@@singleName,format!(@@locFmt)),
          };
          @send(&format!(@@rowFmt))?;
        }
        Ok(())
      }
    }`);
  if(!capture)return;
  const a=capture;
  const ctx=get(),{scope}=ctx;
  inputs(ctx,a,plan.groups.flat());
  function text([t]:Row){
    const s=stringToken(t);need(s!==undefined,"expected string");return JSON.stringify(s);
  }
  function fmt([t]:Row,...expected:string[]){
    const raw=stringToken(t);need(raw&&!/[{}]/.test(raw.replaceAll(/\{[^{}]*\}/g,"")),"malformed format string");
    const fields=Array.from(raw.matchAll(/\{([^{}]*)\}/g),m=>m[1]);
    need(fields.length===expected.length&&fields.every((v,i)=>v===print(a,expected[i])),"field order");
    return JSON.stringify(raw);
  }
  function int([value]:Row){
    need(/^(0|[1-9][0-9]*)$/.test(value)&&Number.isSafeInteger(Number(value)),"integer width");
    return value;
  }
  const impl=plan.items[1];
  const module=plan.notes(plan.items[0].at),head=module.filter(v=>v.startsWith("//!"));
  const note=(end:number,pad="    ")=>plan.notes(end).map(t=>pad+t+"\n").join("");
  const header=module.filter(v=>!v.startsWith("//!"));
  const first=note(impl.at+impl.d.row.indexOf(a.dump[0]));
  const widthNote=note(impl.at+impl.d.row.indexOf(a.ob[0])+1,"                    ");
  const last=note(Infinity);
  const render=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  return render`${head.length?head.join("\n")+"\n\n":""}import { io, Write, @originType, @cx, @row, Input, @position, usize, format, writeln, debugList, Ok, Option } from ${JSON.stringify(ctx.relative(scope,"imports"))};

${header.length?header.join("\n")+"\n":""}const @width: usize = ${int(a.cols)};

export class @context<@life> {
    constructor(private self: Input<@life>) {}
${first}    @dump(@tcx: @cx<@life>, @out: Write): io.Result<void> {
        const { self } = this;
        let $r: io.Result<void>;
        if (!($r = writeln(@out, ${fmt(a.header)})).ok) return $r;
        for (let @region of self.@regions()) {
            if (@originType.@free === self.@definitions[@region >>> 0].@origin.tag) {
                let @class = Option(self.@universal().@classify(@region)).unwrap();
                let @list = self.@relations.@lower(@region);
                if (!($r = writeln(@out,
                    ${fmt(a.mapFmt,"@r:@rw$?","@c:@cw$?","@ob:?")},
                    "'?"+@region,
                    @width,
                    @class,
                    ${int(a.classWidth)},
${widthNote}                    debugList(@list,"'?"),
                )).ok) return $r;
            }
        }

        if (!($r = writeln(@out, ${fmt(a.separator)})).ok) return $r;
        if (!($r = writeln(@out, ${fmt(a.values)})).ok) return $r;
        for (let @region of self.@regions()) {
            if (!($r = writeln(@out,
                ${fmt(a.valFmt,"@r:@rw$?","@ui:4?","@v")},
                "'?"+@region,
                @width,
                "U"+self.@max(self.@sccs.@scc(@region)),
                self.@display(@region),
            )).ok) return $r;
        }

        if (!($r = writeln(@out, ${fmt(a.separator)})).ok) return $r;
        if (!($r = writeln(@out, ${fmt(a.last)})).ok) return $r;
        if (!($r = this.@each(@tcx, @msg => writeln(@out, ${fmt(a.line,"@msg")}, @msg))).ok) return $r;
        return Ok();
    }

${last}    private @each(
        @tcx: @cx<@life>,
        @send: (text: string) => io.Result<void>,
    ): io.Result<void> {
        const { self } = this;
        let $r: io.Result<void>;
        for (let @region of self.@definitions.keys()) {
            let @value = self.@live().@pretty(@region);
            if (@value !== ${text(a.empty)}) {
                if (!($r = @send(format(${fmt(a.liveFmt,"@region:?","@value")}, "'?"+@region, @value))).ok) return $r;
            }
        }

        let @constraints = self.@edges.outlives().iter().collect();
        @constraints.sort_by_key(@key => [@key.@sup, @key.@sub]);
        for (let @item of @constraints) {
            let { @sup, @sub, @locations, @category, @span } = @item;
            let [@name, @arg] = @locations.tag === @position.@all
                ? [${text(a.allName)}, @tcx.@session.@source().@diagnostic(@locations.data)]
                : [${text(a.singleName)}, format(${fmt(a.locFmt,"@loc:?")}, @locations.data.debug())];
            if (!($r = @send(format(${fmt(a.rowFmt,"@sup:?","@sub:?","@category:?","@name","@arg","@span:?")},
                "'?"+@sup, "'?"+@sub, @category.debug(), @name, @arg, @span.debug()))).ok) return $r;
        }
        return Ok();
    }
}
`;
}
