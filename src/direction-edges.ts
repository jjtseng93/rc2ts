import {matchArms} from "./fragment";
import {indent,stringToken} from "./record-code";
import {shape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

type Arm=ReturnType<typeof matchArms>[number];
type Clause=[string,string,string];
const variants:Record<string,Clause>={
  None:["@edgeType::None","{}",""],
  Single:["@edgeType::Single(@to)","@send(@to,@exit)",
    "let { target: @to } = @edges;\n@send(@to, @exit);"],
  Double:["@edgeType::Double(@to,@unwind)","{@send(@to,@exit);@send(@unwind,@exit);}",
    "let { target: @to, unwind: @unwind } = @edges;\n@send(@to, @exit);\n@send(@unwind, @exit);"],
  AssignOnReturn:["@edgeType::AssignOnReturn{return_,cleanup,place}",`{
    if let Some(cleanup)=cleanup{@send(cleanup,@exit);}
    if !return_.is_empty(){
      @analysis.apply_call_return_effect(@exit,@block,place);
      for @to in return_{@send(@to,@exit);}
    }
  }`,`let { return_, cleanup, place } = @edges;
if (cleanup !== null) {
    @send(cleanup, @exit);
}
if (return_.length) {
    @analysis.apply_call_return_effect(@exit, @block, place);
    for (let @to of return_) {
        @send(@to, @exit);
    }
}`],
  SwitchInt:["@edgeType::SwitchInt{targets,discr}",`{
    if let Some(@data)=@analysis.get_switch_int_data(@block,targets,discr){
      let mut @tmp=@analysis.bottom_value(@body);
      for (@i,(@value,@to)) in targets.iter().enumerate(){
        @tmp.clone_from(@exit);
        let @which=@targetIndex::Normal(@i);
        @analysis.apply_switch_int_edge_effect(&mut @tmp,&@data,@which);
        @send(@to,&@tmp);
      }
      @analysis.apply_switch_int_edge_effect(@exit,&@data,@targetIndex::Otherwise,);
      @send(targets.otherwise(),@exit);
    }else{for @to in targets.all_targets(){@send(*@to,@exit);}}
  }`,`let { targets, discr } = @edges;
let @data = @analysis.get_switch_int_data(@block, targets, discr);
if (@data !== null) {
    let @tmp = @analysis.bottom_value(@body);
    let @i = 0;
    for (let [@value, @to] of targets.iter()) {
        @tmp.clone_from(@exit);
        let @which: @targetIndex = { Normal: @i++ };
        @analysis.apply_switch_int_edge_effect(@tmp, @data, @which);
        @send(@to, @tmp);
    }
    @analysis.apply_switch_int_edge_effect(@exit, @data, "Otherwise");
    @send(targets.otherwise(), @exit);
} else {
    for (let @to of targets.all_targets()) {
        @send(@to, @exit);
    }
}`]
};

function clause(arm:Arm,[pattern,body,template]:Clause,n:Capture){
  const local=shape(arm.pattern,pattern,{...n});
  if(!local||!shape(arm.value,body,local))throw SyntaxError("unsupported edge clause "+arm.pattern.join(""));
  return substitute(template,local);
}

export function outgoing(row:string[],n:Capture){
  const arms=matchArms(row),seen=new Set<string>();
  const cases=arms.map(arm=>{
    const kind=arm.pattern[2];
    if(!Object.hasOwn(variants,kind)||seen.has(kind))throw SyntaxError("unrecognized outgoing edge");
    seen.add(kind);
    const body=clause(arm,variants[kind],n);
    return 'case "'+kind+'": '+(body?"{\n"+indent(body+"\nbreak;")+"\n}":"break;");
  });
  if(seen.size!==Object.keys(variants).length)throw SyntaxError("missing outgoing edge");
  return "switch ("+n.edges+".kind) {\n"+indent(cases.join("\n"))+"\n}";
}

export function incoming(row:string[],n:Capture){
  const arms=matchArms(row);
  if(arms.length!==3)throw SyntaxError("unhandled incoming edges");
  const assigned=clause(arms[0],[
    "@edgeType::AssignOnReturn{return_,place,..}if return_.contains(&@block)",
    "{let mut @tmp=@exit.clone();@analysis.apply_call_return_effect(&mut @tmp,@pred,place);@send(@pred,&@tmp);}",
    `let { place } = edges;
let @tmp = @exit.clone();
@analysis.apply_call_return_effect(@tmp, @pred, place);
@send(@pred, @tmp);`],n);
  const message=arms[1].value.find(x=>x.startsWith('"'));
  if(!message||stringToken(message)===undefined||message.includes("{"))throw SyntaxError("unverified bug message");
  const switched=clause(arms[1],[
    "@edgeType::SwitchInt{targets,discr}",`{
      if let Some(@data)=@analysis.get_switch_int_data(@pred,targets,discr){bug!(${message});}
      else{@send(@pred,@exit)}
    }`,`let { targets, discr } = edges;
let @data = @analysis.get_switch_int_data(@pred, targets, discr);
if (@data !== null) {
    bug(MESSAGE);
} else {
    @send(@pred, @exit);
}`],n).replace("MESSAGE",()=>JSON.stringify(stringToken(message)));
  const fallback=clause(arms[2],["_","@send(@pred,@exit)","@send(@pred, @exit);"],n);
  return [
    substitute("let edges = @body.@blocks.at(@pred).@header.edges();",n),
    substitute('if (edges.kind === "AssignOnReturn" && edges.return_.includes(@block)) {',n),
    indent(assigned),'} else if (edges.kind === "SwitchInt") {',indent(switched),"} else {",indent(fallback),"}"
  ].join("\n");
}
