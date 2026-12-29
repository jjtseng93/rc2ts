// Lower literal-keyed instruction tables, keeping one TS call per Rust
// invocation. Verify the forwarding arms with the ordinary macro matcher
// before selecting an operand. The generated module has no token parser.
import {bind,inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

function literal(token:string){
  const value=stringToken(token);
  need(value!==undefined&&!value.includes("\0"),"instruction literal");
  return JSON.stringify(value);
}

function descriptor(row:Row,input?:string,operand?:string){
  if(row[0]==="{")row=inside(row);
  const {fields}=read(row,"TileAsm @@fields");
  const [text,inputs,effect]=parts(inside(fields));
  need(parts(inside(fields)).length===3,"instruction fields");
  const e=read(effect,"effect:Effect::@value").value[0];
  need(["Vector","TileOnly","Memory"].includes(e),"asm side effect");
  const template=input?input+" + "+literal(read(text,"template:concat!($@arg,@@suffix)",{arg:[input]}).suffix[0]):
    literal(read(text,"template:@@value").value[0]);
  let used=false;
  const ops=parts(inside(read(inputs,"operands:&@@values").values,"[")).map(v=>{
    if(operand&&bind(v,"$@arg",{arg:[operand]})){used=true;return operand;}
    const name=read(v,"Operand::@name").name[0];
    need(["Constant","Register","Stride"].includes(name),"unknown operand");
    return "Operand."+name;
  });
  need(!operand||used,"unused operand");
  return `{
    template: ${template},
    operands: [${ops.join(", ")}],
    effect: Effect.${e},
}`;
}

function instruction(name:string,body:Row){
  const rules=importRules(body,true),terminal=rules.at(-1);
  need(terminal,"instruction macro");
  const p=bind(terminal.pattern,"$@m:literal,$@x:expr")??read(terminal.pattern,"$@m:literal");
  const m=typeName(p.m[0]),x=p.x&&typeName(p.x[0]);
  need(m!==x&&m!=="Operand"&&x!=="Operand"&&m!=="Effect"&&x!=="Effect","operand helper shadowing");
  const aliases=new Map<string,string>();
  for(const rule of rules.slice(0,-1)){
    const f=read(rule.pattern,"$@m:literal,@alias");
    const key=typeName(f.alias[0]);
    const e=read(rule.expansion,"@name!($@m,Operand::@value)",{name:[name],m:f.m});
    const v=e.value[0];
    need(key!==m&&x&&!aliases.has(key)&&["Constant","Register","Stride"].includes(v),"operand selector");
    aliases.set(key,v);
  }
  const bindings=[...aliases].map(([k,v])=>"const "+k+" = Operand."+v+";");
  const code=`function ${name}(${m}: str${x?", "+x+": Operand":""}): TileAsm {
    return ${indent(descriptor(terminal.expansion,m,x)).trimStart()};
}`;
  function call(args:Row){
    const match=read(args,x?"@@mnemonic,@selector":"@@mnemonic");
    const lit=literal(match.mnemonic[0]),alias=match.selector?.[0];
    let expanded=expandImports(rules,args);
    need(expanded,"unmatched instruction");
    if(x){
      const v=aliases.get(alias);
      need(v!==undefined,"unknown instruction selector");
      const forward=read(expanded,"@name!(@@lit,Operand::@v)",{name:[name],lit:match.mnemonic,v:[v]});
      expanded=expandImports(rules,[forward.lit[0],",","Operand","::",v]);
      need(expanded,"unmatched nested operand");
    }
    // Validate each concrete expansion as well as the parameterized form.
    read(expanded,"TileAsm{template:concat!(@@lit,@@tail),operands:&@@ops,effect:Effect::@effect,}",{lit:match.mnemonic});
    return name+"("+lit+(alias?", "+alias:"")+")";
  }
  return {call,code,aliases,bindings};
}

export function instructionTable(row:Row){
  const params=read(row,"fn @lookup(@key:&str)->Option<TileAsm> @@body");
  const key=typeName(params.key[0]),lookup=typeName(params.lookup[0]);
  const t=inside(params.body);
  let i=0;
  const macros=new Map<string,ReturnType<typeof instruction>>();
  const ids=[key,lookup,"Operand","Effect","None"];
  while(t[i]==="macro_rules"){
    need(t[i+1]==="!"&&t[i+3]==="{","instruction helper");
    const end=groupEnd(t,i+3),name=typeName(t[i+2]);
    const helper=instruction(name,t.slice(i+4,end-1));
    ids.push(name,...helper.aliases.keys());
    macros.set(name,helper);
    i=end;
  }
  distinct(ids);
  const input=read(t.slice(i),"Some(match @key @@arms)",{key:[key]});
  const arms=matchArms(inside(input.arms)),last=arms.pop();
  need(last&&last.pattern.join("")==="_"&&bind(last.value,"return None"),"missing instruction fallback");
  const labels=new Set<string>();
  const entries=arms.map(({pattern,value})=>{
    const k=literal(pattern[0]),m=bind(value,"@name!@@args");
    need(pattern.length===1&&!labels.has(k),"duplicate instruction");
    labels.add(k);
    const body=m?macros.get(m.name[0])?.call(inside(m.args,"(")):descriptor(value);
    need(body,"unknown instruction macro");
    return "case "+k+": return "+body+";";
  });
  return {lookup,code:[
    "function "+lookup+"("+key+": str): Option<TileAsm> {",
    ...[...macros.values()].map(m=>indent([...m.bindings,m.code].join("\n"))),
    "    switch ("+key+") {",indent(indent(entries.join("\n"))),"        default: return None;","    }","}",
  ].join("\n")};
}
