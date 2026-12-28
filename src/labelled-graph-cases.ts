// Parse the local bindings and expression trees in a renderer test. Constructors
// infer the type of vector literals, including the empty vectors. Rendered
// bytes are already UTF-8 text so read_to_string on the fresh buffer is exact.
import {bind,inside,read,type Captures} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {literal} from "./labelled-graph-code";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";

function text(row:Row){
  const s=literal(row);
  return row[0].startsWith("r")&&!s.includes("`")&&!s.includes("${")&&!s.endsWith("\\")?
    "String.raw`"+s+"`":JSON.stringify(s);
}
type Value="labels"|"options"|"styleList"|"style"|"styles"|"edges"|"vec"|"test"|"str"|"option"|"graph"|"escaped"|"usize"|"edge";

export function graphCase(row:Row,names:Captures,provider:string){
  const h=read(row,"#[test]fn @test() @@body"),test=typeName(h.test[0]),body=inside(h.body);
  const lines=["export function "+test+"() {"],seen=new Map<string,Value>();
  function emit(stmt:string){lines.push("    "+stmt);}
  const c=new MethodSyntax(body);
  const choices=new Map<string,Value>([[names.all[0],"vec"],[names.some[0],"options"],[names.empty[0],"usize"]]);
  const types=new Map<string,Value>([[names.make[0],"edge"],[names.testInput[0],"test"]]);
  function value(row:Row,kind:Value):string{
    const [id]=row;
    if(row.length===1&&seen.has(id)){
      need(seen.get(id)===kind,"variable type");return id;
    }
    if(id==="vec"&&kind!=="str"){
      const arr=read(row,"vec!@@items");
      const element:Value|undefined=kind==="edges"?"edge":kind==="styleList"?"style":kind==="options"?"option":kind==="vec"?"str":undefined;
      need(element,"vector type");
      return "["+parts(inside(arr.items,"[")).map(r=>value(r,element)).join(", ")+"]";
    }
    if(kind==="usize"){
      need(row.length===1&&/^(0|[1-9]\d*)$/.test(id)&&Number.isSafeInteger(Number(id)),"node number");
      return id;
    }
    if(kind==="str")return text(row);
    if(kind==="option"||kind==="styles"){
      if(id==="None"&&row.length===1)return id;
      const a=read(row,"Some(@@@item)");
      return "Some("+value(a.item,kind==="option"?"str":"styleList")+")";
    }
    if(kind==="style"){
      const name=typeName(read(row,"Style::@tag").tag[0]);
      need(provider.includes(" Styles."+name+":")&&name!=="Filled","unit style");
      return "Style."+name;
    }
    const wrapped=kind==="escaped",ctor=wrapped||kind==="graph";
    const arg=ctor?read(row,"@graph::new@@args"):read(row,"@fn@@args");
    const args=parts(inside(arg.args,"("));
    let expected:Value[];
    if(ctor){
      need(id===(wrapped?names.wrapper:names.graph)[0],"graph constructor");
      expected=["str","labels","edges"];if(!wrapped)expected.push("styles");
    }else if(kind==="labels"){
      const k=choices.get(id);need(k,"node label constructor");expected=[k];
    }else{
      need(types.get(id)===kind,"call target");
      expected=kind==="edge"?["usize","usize","str","style"]:["graph"];
    }
    need(args.length===expected.length,"call arity");
    return typeName(id)+(ctor?".new":"")+"("+args.map((r,i)=>value(r,expected[i])).join(", ")+")";
  }
  function variable(){
    const id=typeName(c.take());
    need(!seen.has(id)&&!["assert_eq","Error","Pair","EscWalk","render","Vec","Id","Some","None","Style",...choices.keys(),...types.keys(),names.wrapper[0],names.graph[0]].includes(id),"test binding");
    return id;
  }
  if(bind(body,"let @id=Id::new(@@text);match @id @@arms")){
    const a=read(body,"let @id=Id::new(@@text);match @id @@arms");
    const ok=bind(a.arms,"{Ok(_)=>{}Err(..)=>panic!(@@err),}");
    const p=ok??read(a.arms,"{Ok(_)=>panic!(@@err),Err(..)=>{}}");
    need(!/[{}]/.test(literal(p.err)),"literal panic");
    const id=typeName(a.id[0]);need(id!=="Id"&&id!=="Error","id binding");
    emit("let "+id+" = Id.new("+text(a.text)+")");
    emit("if ("+(ok?"!":"")+id+".ok) throw Error("+text(p.err)+")");
  }else{
    while(c.accept("let")){
      if(c.accept("mut")){
        const writer=variable();c.need("=","Vec","::","new","(",")",";");
        seen.set(writer,"vec");
        emit("let "+writer+" = Vec.new()");
        c.need("let");const g=variable();c.need("=");
        const ctor=[c.take(),"::","new"];c.need("::","new");
        emit("let "+g+" = "+value([...ctor,"(",...c.group("("),")"],"escaped"));
        seen.set(g,"escaped");
        c.need(";","render","(","&",g,",","&","mut",writer,")",".","unwrap","(",")",";");
        emit("render(new Pair(null, new EscWalk("+g+")), "+writer+").unwrap()");
        c.need("let","mut");const r=variable();
        c.need("=","String","::","new","(",")",";","Read","::","read_to_string","(","&","mut","&","*",writer,",","&","mut",r,")",".","unwrap","(",")",";");
        emit("let "+r+" = "+writer+".str");seen.set(r,"str");
      }else{
        const id=variable(),declared=c.accept(":",names.trivial[0]);c.need("=");
        const name=c.take(),kind:Value=choices.has(name)?"labels":name==="Some"?"styles":"test";
        need(!declared||kind==="labels","label annotation");
        const rhs=value([name,"(",...c.group("("),")"],kind);c.need(";");
        emit("let "+id+(declared?": "+names.trivial[0]:"")+" = "+rhs);
        seen.set(id,kind);
      }
    }
    c.need("assert_eq","!","(");const id=c.take(),unwrap=c.accept(".","unwrap","(",")");
    need(seen.get(id)===(unwrap?"test":"str"),"expected test output");
    c.need(",");const expected=text([c.take()]);c.accept(",");c.need(")",";");c.done();
    emit("assert_eq("+id+(unwrap?".unwrap()":"")+", "+expected+")");
  }
  lines.push("}");
  return {test,code:lines.join("\n")};
}
