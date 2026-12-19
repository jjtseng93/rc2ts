import {integerText} from "./package-constants";
import {identifierName,identifierToken,rustTokens,tsName} from "./rust";
import {decodeRustString} from "./unescape";

// Scalar expressions shared by declarations, calls, assignments, macro
// arguments and tail expressions. Never splice unparsed Rust into JavaScript.
type Value={code:string;type:string;constant?:number;simple?:boolean};
type Binding=Value & {mutable:boolean};
export type ScalarSignature={params:string[];result:string};
const integer=/^(?:[iu](?:8|16|32|size)|integer)$/;
const scalar=(ty:string)=>(ty!=="integer" && integer.test(ty)) || ["bool","str","char"].includes(ty);
const nameOf=(word:string)=>identifierName(word).normalize("NFC");
const globals=new Set(["console","Math","Number","BigInt","process","globalThis","Infinity","NaN","undefined"]);
const keywords=new Set("as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while async await dyn".split(" "));
export function scalarName(name:string){
  return globals.has(name) || keywords.has(name) || /^(?:yield|implements|private|protected|public|import|export|this|try|finally|catch|super|switch)$/.test(name)
    ? "$"+name : tsName(name);
}

// Record free function signatures at module depth before translating bodies,
// so calls can precede declarations. Complex types use the item resolver.
export function scalarSignature(code:string[],i:number):ScalarSignature|undefined{
  if(!identifierToken(code[i+1]) || code[i+2]!=="(")return;
  const params:string[]=[];
  let j=i+3;
  function ty(){
    if(code[j]==="&" && code[j+1]==="str"){j+=2;return "str";}
    return code[j++];
  }
  while(code[j]!==")"){
    if(code[j]==="mut")j++;
    if(!identifierToken(code[j]) || code[j+1]!==":")return;
    j+=2;
    params.push(ty());
    if(code[j]!==",")break;
    j++;
  }
  if(code[j++]!==")")return;
  let result="()";
  if(code[j]==="->"){
    j++;
    if(code[j]==="(" && code[j+1]===")")j+=2;
    else result=ty();
  }
  if(code[j]==="{" && params.every(scalar) && (result==="()" || scalar(result)))
    return {params,result};
}

const precedence=new Map([
  ["||",1],["&&",2],["==",3],["!=",3],["<",3],["<=",3],[">",3],[">=",3],
  ["+",4],["-",4],["*",5],["/",5],["%",5],
]);

type Options={
  source?:string;
  signatures:ReadonlyMap<string,ScalarSignature>;
  params:ReadonlyMap<string,string>;
  mutable:ReadonlySet<string>;
  result:string;
  standard:(name:string)=>boolean;
};

// A member access or a block-local use needs the item translator's scope.
// Defer structurally, before committing any local names or type declarations.
const otherExpression=Symbol();
export function scalarBlock(tokens:string[],start:number,options:Options){
  try{return render(tokens,start,options);}
  catch(error){if(error!==otherExpression)throw error;}
}
function render(tokens:string[],start:number,options:Options){
  const {source,signatures,params,mutable,result,standard}=options;
  if(tokens[start]!=="{" || (result!=="()" && !scalar(result)))return;
  const aliases=new Set<string>();
  let scope=new Map<string,Binding>();
  let occupied=new Set([...signatures.keys()].map(scalarName));
  const versions=new Map<string,number>();
  function localName(name:string){
    const base=scalarName(name);
    let code=base;
    if(occupied.has(code)){
      // Rust identifiers cannot contain '$'. A numeric suffix keeps a
      // long sequence of shadowing declarations compact and collision-free.
      const version=(versions.get(base)??0)+1;
      versions.set(base,version);
      code=base+"$"+version;
    }
    occupied.add(code);
    return code;
  }
  let pos=start+1;
  function peek(ahead=0){
    while(tokens[pos]?.startsWith("//"))pos++;
    let i=pos;
    while(ahead-->0){
      i++;
      while(tokens[i]?.startsWith("//"))i++;
    }
    return tokens[i];
  }
  function take(word:string){
    if(peek()!==word)return false;
    pos++;
    return true;
  }
  function fail(message:string,at=pos):never{
    if(source!==undefined){
      const offsets:number[]=[];
      const original=rustTokens(source,false,offsets);
      // Attribute selection and macro expansion can change token positions.
      // Only give a line if it still refers to the original source.
      let i=0,j=0;
      while(i<at && (tokens[i]?.startsWith("//") || tokens[i]===original[j])){
        if(!tokens[i].startsWith("//"))j++;
        i++;
      }
      if(i===at && tokens[i]===original[j])
        throw new SyntaxError("第 "+source.slice(0,offsets[j]??source.length).split("\n").length+" 行："+message);
    }
    throw new SyntaxError(message);
  }
  function expect(word:string){
    if(!take(word))fail("預期 "+word+"，讀到 "+(peek()??"檔案結尾"));
  }
  function ident(){
    const token=peek();
    if(!identifierToken(token) || keywords.has(token))fail("預期識別字");
    pos++;
    return nameOf(token);
  }
  function reference(name:string):Binding{
    const value=scope.get(name);
    if(!value)fail("找不到區域變數 "+name);
    return value;
  }
  function unify(a:string,b:string){
    if(a===b)return a;
    if(integer.test(a) && b==="integer")return a;
    if(integer.test(b) && a==="integer")return b;
    return fail("型別不符 "+a+" 與 "+b);
  }
  function checkRange(value:Value,type=value.type){
    const n=value.constant;
    if(n===undefined || !integer.test(type) || type==="integer")return;
    const width=type.endsWith("size")?64:Number(type.slice(1));
    const signed=type.startsWith("i");
    const limit=2**(signed?width-1:width);
    if(n<(signed?-limit:0) || n>=limit)fail("整數超出 "+type+" 範圍");
  }
  function stringLiteral(){
    const token=peek(),raw=/^r(#{0,255})"/.exec(token);
    if(!raw && !token?.startsWith('"'))fail("預期字串常值");
    const text=token.replaceAll("\r\n","\n");
    if(text.includes("\r"))fail("字串含有單獨的 CR");
    if(raw){pos++;return text.slice(raw[0].length,-raw[1].length-1);}
    try{
      const value=decodeRustString(text.slice(1,-1));
      pos++;
      return value;
    }catch(error){
      if(error instanceof SyntaxError)fail(error.message);
      throw error;
    }
  }
  function primary():Value{
    const token=peek();
    if(take("(")){
      const value=expression();
      expect(")");
      return {...value,code:"("+value.code+")"};
    }
    if(take("-") || take("!")){
      const value=primary(),negate=token==="-";
      if(negate ? !integer.test(value.type) || value.type.startsWith("u") : value.type!=="bool")
        fail("不支援一元運算 "+token+value.type);
      return {type:value.type,code:token+(value.code.startsWith("-")?" ":"")+value.code,
        constant:value.constant===undefined?undefined:-value.constant};
    }
    if(/^\d/.test(token)){
      const suffix=token.match(/[ui](?:8|16|32|64|128|size)$/)?.[0];
      const type=suffix??"integer";
      const code=integerText(suffix?token.slice(0,-suffix.length):token);
      if(code===undefined || !integer.test(type))fail("不支援的整數常值 "+token);
      pos++;
      return {code,type,constant:Number(code.replaceAll("_","")),simple:true};
    }
    if(/^(?:r#*)?"/.test(token))return {code:JSON.stringify(stringLiteral()),type:"str",simple:true};
    if(token?.startsWith("'") && token.length>=3 && token.endsWith("'")){
      const ch=decodeRustString(token.slice(1,-1));
      if([...ch].length!==1)fail("預期單一 Unicode 純量值");
      pos++;
      return {code:JSON.stringify(ch),type:"char",simple:true};
    }
    if(take("true") || take("false"))return {code:token,type:"bool",simple:true};
    if(result!=="()" && (!identifierToken(token) || keywords.has(token) ||
        ["::","!","{","."].includes(peek(1)) ||
        (!scope.has(nameOf(token)) && !signatures.has(nameOf(token)))))throw otherExpression;
    const name=ident();
    if(!take("("))return reference(name);
    const signature=signatures.get(name);
    if(!signature || scope.has(name))fail("無法確認呼叫 "+name);
    const args:string[]=[];
    while(!take(")")){
      const arg=expression();
      if(args.length>=signature.params.length)fail("函式引數數量不符 "+name);
      checkRange(arg,unify(signature.params[args.length],arg.type));
      args.push(arg.code);
      if(!take(",")){expect(")");break;}
    }
    if(args.length!==signature.params.length)fail("函式引數數量不符 "+name);
    return {code:scalarName(name)+"("+args.join(", ")+")",type:signature.result};
  }
  function binary(left:Value,op:string,right:Value):Value{
    const type=unify(left.type,right.type);
    checkRange(left,type);
    checkRange(right,type);
    const level=precedence.get(op)!;
    // unify has established that both operands use the same JS primitive.
    // Rust == and != therefore need no coercion or operator change.
    const code=left.code+" "+op+" "+right.code;
    if(level<3 && type==="bool")return {code,type};
    if(level===3 && (integer.test(type) || ["==","!="].includes(op)))return {code,type:"bool"};
    if(level<4 || !integer.test(type))fail("不支援的純量運算 "+type+" "+op);
    const a=left.constant,b=right.constant;
    if((op==="/" || op==="%") && b===0)fail("整數除數不可為零");
    if((op==="/" || op==="%") && b===undefined){
      // BigInt division truncates toward zero and rejects zero divisors.
      // Each operand is evaluated once. A known nonzero divisor keeps the
      // cheaper number operation below.
      return {type,code:"Number(BigInt("+left.code+") "+op+" BigInt("+right.code+"))"};
    }
    let constant:number|undefined;
    if(a!==undefined && b!==undefined){
      constant=op==="+"?a+b:op==="-"?a-b:op==="*"?a*b:op==="/"?Math.trunc(a/b):a%b;
      if(!Number.isSafeInteger(constant))fail("超過安全整數範圍");
    }
    return {type,code:op==="/"?"Math.trunc("+code+")":code,constant};
  }
  function expression(min=1):Value{
    let value=primary();
    let compared=false;
    while(true){
      let op=peek();
      if(result!=="()" && [".","[","as","::"].includes(op))throw otherExpression;
      if((op==="<" || op===">") && peek(1)==="=")op+="=";
      const level=precedence.get(op);
      if(!level || level<min)break;
      if(level===3 && compared)fail("不支援連續比較");
      compared=level===3;
      pos++;
      if(op==="<=" || op===">=")expect("=");
      value=binary(value,op,expression(level+1));
    }
    checkRange(value);
    return value;
  }

  const lines=["{"];
  let indent="    ";
  const emit=(statement:string)=>lines.push(indent+statement+";");
  let temporary=0;
  function output(macro:string){
    if(!standard(macro))fail("無法確認輸出巨集來源 "+macro);
    expect(macro);
    expect("!");
    const close=take("(")?")":take("[")?"]":take("{")?"}":fail("預期輸出巨集引數");
    const at=pos;
    const newline=macro.endsWith("ln"),stderr=macro.startsWith("e");
    const text=newline && peek()===close?"":stringLiteral();
    const args:Value[]=[],named=new Map<string,number>();
    while(take(",") && peek()!==close){
      if(identifierToken(peek()) && peek(1)==="="){
        const name=ident();
        expect("=");
        if(named.has(name))fail("重複的格式化引數 "+name);
        named.set(name,args.length);
      }else if(named.size)fail("具名引數之後不可使用位置引數");
      const value=expression();
      if(value.type==="()")fail("沒有可輸出的值");
      args.push(value);
    }
    expect(close);
    if(!take(";") && close!=="}" && peek()!=="}")fail("預期 ;");

    const parts=[""],fields:(number|string)[]=[],used=new Set<number>();
    let next=0,offset=0;
    for(const match of text.matchAll(/\{\{|\}\}|\{([^{}]*)\}|[{}]/gu)){
      const [whole,field]=match;
      parts[parts.length-1]+=text.slice(offset,match.index);
      offset=match.index+whole.length;
      if(field===undefined){
        if(whole.length===1)fail("格式字串的大括號不成對",at);
        parts[parts.length-1]+=whole[0];
        continue;
      }
      let index:number;
      if(!field)index=next++;
      else if(/^\d+$/.test(field))index=Number(field);
      else if(identifierToken(field) && !field.startsWith("r#")){
        const name=nameOf(field),arg=named.get(name);
        if(arg===undefined){
          if(!scope.has(name))fail("找不到格式化引數 "+name,at);
          fields.push(reference(name).code);
          parts.push("");
          continue;
        }
        index=arg;
      }else fail("不支援的格式化欄位 {"+field+"}",at);
      if(index>=args.length)fail("缺少格式化引數 "+index,at);
      used.add(index);
      fields.push(index);
      parts.push("");
    }
    parts[parts.length-1]+=text.slice(offset);
    if(used.size!==args.length)fail("有未使用的格式化引數",at);
    // Evaluate explicit arguments once, in source order, even when fields
    // are repeated or reordered. Captures simply read their local binding.
    const order=fields.filter((id):id is number=>typeof id==="number");
    const store=order.some((id,i)=>i!==id);
    const rendered=args.map(({code,simple})=>{
      // Scalar bindings cannot be borrowed or mutated by the supported
      // calls. Reading one again, like a literal, needs no temporary.
      if(!store || simple)return code;
      const id="$arg"+temporary++;
      emit("const "+id+" = "+code);
      return id;
    });
    const values=fields.map(id=>typeof id==="string"?id:rendered[id]);
    const log=stderr?"console.error":"console.log";
    if(newline && (!values.length || !text.includes("%"))){
      // Bun's %s converts primitives without JS debug quoting. A percent
      // from Rust text must never become a Bun format directive.
      emit(log+"("+[JSON.stringify(parts.join("%s")),...values].join(", ")+")");
    }else{
      const escape=(str:string)=>JSON.stringify(str).slice(1,-1).replace(/[\x60$]/g,"\\$&");
      let template=escape(parts[0]);
      for(let i=0;i<values.length;i++)template+="${"+values[i]+"}"+escape(parts[i+1]);
      emit((newline?log:stderr?"process.stderr.write":"process.stdout.write")+"(\x60"+template+"\x60)");
    }
  }
  for(const [name,type] of params){
    const ty=type==="&"?"str":type;
    if(!scalar(ty))return;
    occupied.add(scalarName(name));
    scope.set(name,{code:scalarName(name),type:ty,mutable:mutable.has(name),simple:true});
  }
  const parents:{scope:Map<string,Binding>;occupied:Set<string>}[]=[];
  let returned=false;
  while(true){
    if(take("}")){
      const parent=parents.pop();
      if(!parent)break;
      ({scope,occupied}=parent);
      indent=indent.slice(4);
      lines.push(indent+"}");
      continue;
    }
    const word=peek();
    if(returned)fail("回傳後仍有未翻譯的陳述式");
    if(take(";"))continue;
    if(take("{")){
      if(result!=="()")throw otherExpression;
      parents.push({scope,occupied});
      scope=new Map(scope);
      occupied=new Set(occupied);
      lines.push(indent+"{");
      indent+="    ";
      continue;
    }
    if(take("let")){
      const mut=take("mut"),name=ident();
      let annotation="";
      if(take(":")){
        const borrow=take("&");
        annotation=ident();
        if(!scalar(annotation) || borrow!==(annotation==="str") || !standard(annotation))
          fail("不支援的區域型別 "+annotation);
        aliases.add(annotation);
      }
      expect("=");
      const value=expression();
      expect(";");
      const type=annotation?unify(annotation,value.type):value.type;
      checkRange(value,type);
      if(name==="_"){emit(value.code);continue;}
      if(value.type==="()")fail("需要有值的初始運算式");
      const code=localName(name);
      scope.set(name,{code,type,mutable:mut,constant:mut?undefined:value.constant,simple:true});
      emit("let "+code+(annotation?": "+annotation:"")+" = "+value.code);
      continue;
    }
    if(["println","eprintln","print","eprint"].includes(word) && peek(1)==="!"){
      output(word);
      continue;
    }
    if(identifierToken(word) && (peek(1)==="=" ||
        (["+","-","*","/","%"].includes(peek(1)) && peek(2)==="="))){
      const name=ident(),left=reference(name);
      if(!left.mutable)fail("不可重新賦值給 "+name);
      const op=peek()==="="?"":tokens[pos++];
      expect("=");
      const right=expression();
      expect(";");
      checkRange(right,unify(left.type,right.type));
      if(op){
        const assigned=binary(left,op,{...right,code:"("+right.code+")"});
        if(op==="/" || (op==="%" && right.constant===undefined)){
          emit(left.code+" = "+assigned.code);
          continue;
        }
      }
      emit(left.code+" "+op+"= "+right.code);
      continue;
    }
    const explicit=take("return");
    if(explicit && (peek()===";" || peek()==="}")){
      if(result!=="()")fail("缺少回傳值");
      take(";");
      emit("return");
      returned=true;
      continue;
    }
    const value=expression();
    const semi=take(";");
    if(!semi && peek()!=="}")fail("預期 ;");
    if(explicit || !semi){
      checkRange(value,unify(result,value.type));
      returned=true;
    }
    emit((explicit || (!semi && result!=="()")?"return ":"")+value.code);
  }
  if(result!=="()" && !returned)fail("缺少回傳值");
  return {code:[...lines,"}"].join("\n"),aliases,end:pos};
}
