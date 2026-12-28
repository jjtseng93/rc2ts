import {item,top} from "./fragment";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {substitute} from "./visitor-walker";

export function analysisDefaults(owner:RecordScope,n:Capture,spec:string,withEdges=false){
  const trait=item(owner.source().tokens,"trait",n.analysisType);
  const vars={...n};
  requireShape(trait.head,"pub trait @analysisType<'@tcx>",vars);
  const rows=new Map<string,string[]>();
  for(const d of members(trait.tokens,trait.head.length)){
    const row=d.row.slice(d.start);
    if(d.vis||!["fn","type","const"].includes(row[0])||rows.has(row[1]))throw SyntaxError("unsupported analysis item");
    rows.set(row[1],row);
  }
  const dispatch=rows.get(n.apply)!;
  const open=top(dispatch,"{");
  requireShape(dispatch.slice(0,open),`fn @apply<'@mir>(&self,@value:&mut Self::@domain,@block:@index,
    @data:&'@mir @entry<'@tcx>,@keyArg:@key,)`,vars);
  requireShape(dispatch.slice(open+1,-1),`let @offset=@keyArg.@offset;
    let @terminal=@data.@statements.len();
    let @loc=@location{@block,@offset};
    let @flag=@offset==@terminal;
    if !@flag{
      let @statement=&@data.@statements[@offset];
      match @keyArg.@field{
        @tag::@early=>self.@beforeStmt(@value,@statement,@loc),
        @tag::@primary=>self.@afterStmt(@value,@statement,@loc),
      }
    }else{
      let @term=&@data.@header;
      match @keyArg.@field{
        @tag::@early=>self.@beforeTerm(@value,@term,@loc),
        @tag::@primary=>{self.@afterTerm(@value,@term,@loc);}
      }
    }`,vars);
  const lines=new Map<string,string>();
  const code=(s:string)=>substitute(s,vars);
  const member=(name:string,pattern:string,template:string)=>{
    requireShape(rows.get(name)??[],pattern,vars);
    lines.set(name,code(template));
  };
  member(n.domain,"type @domain:Clone+JoinSemiLattice;","declare readonly @domain: Domain;");
  member(n.direction,"type @direction:@directionType=Forward;",withEdges?
    "readonly @direction: @directionType = Forward;":"abstract readonly @direction: @directionType<$@tcx>;");
  if(withEdges){
    member("SwitchIntData","type SwitchIntData=!;","declare readonly SwitchIntData: never;");
    member("initialize_start_block","fn initialize_start_block(&self,body:&mir::@bodyType<'@tcx>,state:&mut Self::@domain);",
      'abstract initialize_start_block(body: mir.@bodyType<$@tcx>, state: this["@domain"]): void;');
    member("get_terminator_edges",`fn get_terminator_edges<'@mir>(&self,_state:&Self::@domain,
      terminator:&'@mir mir::@headerType<'@tcx>,_location:@location,)->TerminatorEdges<'@mir,'@tcx>{
        terminator.edges()
      }`,`get_terminator_edges<$@mir>(_state: this["@domain"], terminator: mir.@headerType<$@tcx>, _location: @location): mir.TerminatorEdges<unknown, $@tcx> {
    return terminator.edges();
}`);
    member("apply_call_return_effect",`fn apply_call_return_effect(&self,_state:&mut Self::@domain,
      _block:@index,_return_places:CallReturnPlaces<'_,'@tcx>,){}`,
      'apply_call_return_effect(_state: this["@domain"], _block: @index, _return_places: mir.CallReturnPlaces<unknown, $@tcx>) {}');
    member("get_switch_int_data",`fn get_switch_int_data(&self,_block:mir::@index,
      _targets:&mir::SwitchTargets,_discr:&mir::Operand<'@tcx>,)->Option<Self::SwitchIntData>{None}`,
      'get_switch_int_data(_block: @index, _targets: mir.SwitchTargets, _discr: mir.Operand<$@tcx>): Option<this["SwitchIntData"]> { return None; }');
    member("apply_switch_int_edge_effect",`fn apply_switch_int_edge_effect(&self,_state:&mut Self::@domain,
      _data:&Self::SwitchIntData,_target_idx:SwitchTargetIndex,){unreachable!();}`,
      'apply_switch_int_edge_effect(_state: this["@domain"], _data: this["SwitchIntData"], _target_idx: SwitchTargetIndex) { throw Error("unreachable"); }');
  }
  member(n.bottom,"fn @bottom(&self,@input:&mir::@bodyType<'@tcx>)->Self::@domain;",
    'abstract @bottom(@input: mir.@bodyType<$@tcx>): this["@domain"];');
  const branch=(ref:string,access:string,suffix:string)=>`let @${ref} = @data.${access};
switch (@keyArg.@field) {
    case @tag.@early: self.@before${suffix}(@value, @${ref}, @loc); break;
    case @tag.@primary: self.@after${suffix}(@value, @${ref}, @loc); break;
}`;
  lines.set(n.apply,code(`@apply<$@mir>(@value: this["@domain"], @block: @index, @data: @entry<$@tcx>, @keyArg: @key) {
    let self = this;
    let @offset = @keyArg.@offset;
    let @terminal = @data.@statements.length;
    let @loc = { @block, @offset };
    let @flag = @offset === @terminal;
    if (!@flag) {
        if (@offset < 0 || @offset >= @terminal) throw RangeError("statement index");
${indent(indent(branch("statement","@statements[@offset]","Stmt")))}
    } else {
${indent(indent(branch("term","@header","Term")))}
    }
}`));
  for(const key of ["beforeStmt","afterStmt","beforeTerm","afterTerm"]){
    const name=typeName(vars[key]),row=rows.get(name);
    const arg=key.endsWith("Stmt")?"@stmt":"@headerType";
    const empty=row?.at(-1)==="}";
    const params=shape(row??[],`fn @hook(&self,@x:&mut Self::@domain,@y:&mir::${arg}<'@tcx>,@z:@location,)${empty?"{}":";"}`,{...vars});
    if(!params)throw SyntaxError("unsupported effect hook "+name);
    lines.set(name,substitute(`${empty?"":"abstract "}@hook(@x: this["@domain"], @y: mir.${arg}<$@tcx>, @z: @location)${empty?" {}":": void;"}`,params));
  }
  const source=[...trait.head,"{"],output:string[]=[];
  for(const [name,row] of rows){
    const line=lines.get(name);
    if(line){output.push(indent(line));source.push(...row);}
  }
  source.push("}");
  const ts=code(`import { mir, @index, @entry, @location, @tag, @key, Domain, @directionType${withEdges?", Forward, SwitchTargetIndex, Option, None":""} } from ${JSON.stringify(spec)};

export abstract class @analysisType<$@tcx> {
${output.join("\n")}
}
`);
  return {ts,report:checkSimilarity(owner.id+"::"+n.apply,source.join(" "),ts)};
}
