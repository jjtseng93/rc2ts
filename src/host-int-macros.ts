// Value expressions in macro_rules! are expanded at each reference.
// Block macros capture use-site aliases and constants as explicit parameters.
// Recheck each invocation (including nested calls), emitting just one body.
import {IntExpr} from "./host-int-expr";
import {enumBlock} from "./host-word-enum";
import {integer,width,wordLiteral,type WordBindings} from "./host-word-expr";
import {outside,type Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

type Macro={body:Row;code?:string;check?:boolean;active?:boolean;called?:boolean};
function unique(name:string,used:Set<string>){
  typeName(name);
  if(integer.test(name)||used.has(name))throw SyntaxError("shadowed integer binding "+name);
  used.add(name);
}

export function integerMacros(row:Row,env:WordBindings){
  const macros=new Map<string,Macro>();
  const names=new Set([...env.reserved,...env.imports.keys(),"Array","assert_eq","Option","bool","Word","Integer","IntResult","assert_int_eq","shift","narrow"]);
  const scope=env.scope;
  if(!scope.prelude("assert_eq")||scope.macro(["assert_eq"]))throw SyntaxError("shadowed assertion");
  function define(name:string,tokens:Row){
    unique(name,names);
    const rules=importRules(tokens,true);
    if(rules.length!==1)throw SyntaxError("expected one integer macro rule");
    const {pattern,expansion}=rules[0],macro:Macro={body:expansion};
    if(pattern.length){
      const vars=shape(pattern,"$@ty:ty,$@expr:expr");
      if(!vars||vars.ty===vars.expr||!shape(expansion,"{const @expected:$@ty=$@expr;assert_eq!($@expr,@expected);}",vars))
        throw SyntaxError("unsupported integer check macro");
      unique(vars.expected,new Set(["Array","assert_int_eq"]));
      const ty="$"+vars.ty,expr="$"+vars.expr;
      env.use("IntResult");env.use("Word");env.use("assert_int_eq");
      macro.check=true;
      // Array.from invokes the zero-argument thunk twice in order.
      macro.code="function "+name+"<R extends IntResult>("+ty+":Word, "+expr+":()=>R){\n"+
        "  const ["+vars.expected+", $$actual] = Array.from({length:2}, "+expr+");\n"+
        "  assert_int_eq("+ty+", $$actual, "+vars.expected+");\n}";
    }
    macros.set(name,macro);
    return macro;
  }
  function call(name:string,args:Row,e:IntExpr){
    const macro=macros.get(name);
    if(!macro||macro.active)throw SyntaxError("unknown or recursive integer macro "+name);
    macro.called=true;
    if(macro.check){
      const comma=outside(args,","),ty=args.slice(0,comma);
      const option=shape(ty,"Option<@type>"),tuple=shape(ty,"(@type,bool)");
      if(option&&!scope.prelude("Option")||tuple&&!scope.primitive("bool")||!option&&!tuple&&ty.length!==1)
        throw SyntaxError("unsupported assertion type");
      const type=e.type(option?.type??tuple?.type??ty[0]);
      const expr=e.parse(args.slice(comma+1),type);
      if(expr.kind!==(option?"option":tuple?"tuple":"scalar"))throw SyntaxError("incorrect assertion result type");
      const result=option?env.use("Option")+"<"+type+">":tuple?"["+type+", "+env.use("bool")+"]":type;
      return name+"<"+result+">("+type+", ()=>"+expr.code+");";
    }
    if(args.length)throw SyntaxError("expected no arguments");
    const params=[...e.aliases.keys(),...e.values.keys()];
    const signature=params.map(k=>k+": "+env.use(e.aliases.has(k)?"Word":"Integer"));
    macro.active=true;
    const aliases=[...e.aliases.keys()].map(k=>"type "+k+" = bigint;");
    const code="function "+name+"("+signature.join(", ")+"){\n"+indent([...aliases,body(macro.body,e,false)].join("\n"))+"\n}";
    if(macro.code&&macro.code!==code)throw SyntaxError("inconsistent numeric macro binding");
    macro.active=false;
    macro.code=code;
    return name+"("+params.join(", ")+");";
  }
  function body(tokens:Row,e:IntExpr,local:boolean){
    const out:Row=[],used=new Set(names);
    for(let i=0;i<tokens.length;){
      const name=tokens[i];
      if(name.startsWith("//")){out.push(name);i++;continue;}
      if(local&&(name==="type"||name==="const")){
        const end=outside(tokens,";",i),def=tokens.slice(i,end),key=def[1];
        unique(key,used);
        if(end===tokens.length)throw SyntaxError("invalid local integer declaration");
        if(name==="type"){
          if(!shape(def,"type @k=@v"))throw SyntaxError("invalid integer alias");
          e.aliases.set(key,env.primitive(def[3]));
          out.push("type "+key+" = "+def[3]+";", "const "+key+" = "+def[3]+";");
        }else{
          const ty=def[3],target=e.aliases.get(ty),n=wordLiteral(def.slice(5));
          if(!target||def[2]!==":"||def[4]!=="="||!n)throw SyntaxError("invalid integer constant");
          e.values.set(key,ty);
          out.push("const "+key+" = new "+env.use("Integer")+"("+ty+", "+width(n,target).code+");");
        }
        i=end+1;
      }else{
        if(tokens[i+1]!=="!"||tokens[i+2]!=="(")throw SyntaxError("expected numeric macro invocation");
        const end=groupEnd(tokens,i+2);
        if(tokens[end]!==";")throw SyntaxError("missing invocation terminator");
        out.push(call(name,tokens.slice(i+3,end-1),e));
        i=end+1;
      }
    }
    return out.join("\n");
  }
  const main:(Macro|string)[]=[];
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){main.push(row[i++]);continue;}
    if(row[i]==="macro_rules"&&row[i+1]==="!"&&row[i+3]==="{"){
      const end=groupEnd(row,i+3);
      main.push(define(row[i+2],row.slice(i+4,end-1)));
      i=end;
    }else if(row[i]==="{"){
      const end=groupEnd(row,i),inner=row.slice(i+1,end-1);
      const block=inner.includes("enum")?enumBlock(inner,env,new Set(names)):body(inner,new IntExpr(env),true);
      main.push("{\n"+indent(block)+"\n}");
      i=end;
    }else{
      const next=outside(row,";",i)+1;
      main.push(body(row.slice(i,next),new IntExpr(env),false));
      i=next;
    }
  }
  if([...macros.values()].some(m=>!m.called))throw SyntaxError("unused integer macro");
  return "{\n"+indent(main.map(m=>typeof m==="string"?m:m.code!).join("\n"))+"\n}";
}
