// Project a sum of single-payload enums. The discriminant is the name of
// the concrete payload type. This is injective only after checking every
// variant, including any uninhabited ones.
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import {attributes,type RecordBinding,type RecordScope} from "./record-index";
import {emptyEnum,metadata,receiverMatch,shape,type Capture} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {visibility} from "./use";

type Flavor="symbol"|"text"|"convert"|"validate"|"write"|"visit"|"suggest"|"info"|"default"|"pairs"|"chars"|"empty";
type Route={key:string;binding?:RecordBinding;empty:boolean};
type Params={name:string;type:string}[];
export type Delegate={
  id:string;kind:Flavor;params:Params;result:string;code:string;
  arities:Map<string,number>;
};
export type Dispatch={ts:string;source:string;methods:Map<Flavor,Delegate>;routes:Map<string,Route>};

export function enumBody(scope:RecordScope,name:string){
  const d=scope.source().items.get(name);
  if(!d||!metadata(d.attrs)||d.vis!=="pub"||d.row[d.start]!=="enum"||d.row[d.start+2]!=="{")
    throw SyntaxError("missing enum "+name);
  return {source:d.row.join(" "),body:d.row.slice(d.start+3,-1)};
}

function payloads(scope:RecordScope,name:string){
  const decl=enumBody(scope,name);
  const routes=new Map<string,Route>();
  const tags=new Set<string>(),items:string[]=[];
  for(const [key,variant] of variants(decl.body)){
    const type=variant.tuple?.[0];
    if(variant.fields||variant.tuple&&(variant.tuple.length!==1||type!.length!==1))
      throw SyntaxError("expected single-field enum variant "+key);
    let binding:RecordBinding|undefined,empty=false;
    if(type){
      binding=scope.find(type);
      if(!binding||!["enum","struct"].includes(binding.kind)||binding.name!==type[0]||binding.owner===scope||!binding.owner.local)
        throw SyntaxError("unknown enum payload "+type.join(""));
      const item=binding.owner.source().items.get(binding.name);
      if(binding.expanded===undefined&&!item)throw SyntaxError("missing payload declaration "+binding.name);
      empty=binding.kind==="enum"&&(binding.expanded!==undefined?!binding.expanded.length:emptyEnum(item!));
    }
    const tag=binding?.name??key;
    if(tags.has(tag))throw SyntaxError("non-unique payload type "+tag);
    tags.add(tag);
    routes.set(key,{key,binding,empty});
    items.push(typeName(key)+": tag("+JSON.stringify(tag)+"),");
  }
  const ts="export const "+name+" = {\n"+indent(items.join("\n"))+"\n} as const;";
  return {routes,source:decl.source,ts};
}

function signature(row:Row,n:Capture,category:boolean){
  const h=functionHeader(row,0);
  if(!h||h.generics.length||h.predicates.length||h.params[0]?.join("")!=="self"||
     row[h.body]!=="{"||groupEnd(row,h.body)!==row.length)return;
  const id=typeName(h.name);
  if(!category&&h.params.length===2&&!h.result.length){
    const visitor=shape(h.params[1],"mut @cb:impl FnMut(@outer)",{outer:n.Outer});
    if(visitor)return {id,kind:"visit" as const,result:"void",body:row.slice(h.body+1,-1),
      params:[{name:typeName(visitor.cb),type:"(r: "+n.Outer+") => void"}]};
  }
  const args=h.params.slice(1).map(parameter);
  if(args.some(p=>!p||p.mutable))return;
  const params=args.map(p=>({name:typeName(p!.name),type:p!.type.join("")}));
  const types=params.map(p=>p.type).join(",");
  if(new Set(params.map(p=>p.name)).size!==params.length)return;
  const value=h.result.join("");
  let kind:Flavor,result:string;
  if(!category){
    if(!types&&id===n.name&&value==="Cow<'static,str>"){
      kind="text";result="Cow<$static<str>>";
    }else if(!types&&id===n.category&&value===n.OuterClass){
      kind="convert";result=value;
    }else if(id===n.validate&&types===[n.Arch,n.Model,"&FxIndexSet<Symbol>","&"+n.Target,"bool"].join(",")&&
        value==="Result<(),&'staticstr>"){
      kind="validate";result="Result<void, str>";
      params[2].type="FxIndexSet<Symbol>";
      params[3].type=n.Target;
    }else if(types==="&mutdynfmt::Write,"+n.Arch+",Option<char>"&&value==="fmt::Result"){
      kind="write";result="fmt.Result";
      params[0].type="fmt.Write";
    }else return;
  }else if(!types&&value==="Symbol"&&id===n.label){
    kind="symbol";result=value;
  }else if(types===n.Arch+","+n.Value&&value==="Option<Self>"){
    kind="suggest";result="Option<"+n.OuterClass+">";
  }else if((types===n.Arch||types===n.Arch+","+n.Value)&&shape(h.result,"Option<@Info>")){
    const info=typeName(h.result[2]);
    if(n.Info&&n.Info!==info)throw SyntaxError("incompatible delegation results");
    n.Info=info;
    kind=params.length===1?"default":"info";result=value;
  }else if(types===n.Arch+",bool"&&value==="Cow<'static,[("+n.Value+",Option<Symbol>)]>"){
    kind="pairs";result="Cow<$static<[["+n.Value+", Option<Symbol>]]>>";
  }else if(types===n.Arch+",bool"&&value==="&'static[char]"){
    kind="chars";result="$static<[char]>";
  }else if(types===n.Arch+",bool"&&value==="bool"){
    kind="empty";result=value;
  }else return;
  return {id,kind,params,result,body:row.slice(h.body+1,-1)};
}

function callArgs(expr:Row,local:string,id:string,params:Params,optional:boolean){
  if(expr[0]!==local||expr[1]!=="."||expr[2]!==id||expr[3]!=="("||groupEnd(expr,3)!==expr.length)
    throw SyntaxError("expected direct payload method "+id);
  const args=parts(expr.slice(4,-1),true);
  if(args.length!==params.length&&!(optional&&args.length+1===params.length)||
     args.some((a,i)=>a.length!==1||a[0]!==params[i].name||a[0]===local))
    throw SyntaxError("mismatched forwarding parameters "+id);
  return args.map(a=>a[0]);
}

function fallback(scope:RecordScope,kind:Flavor,expr:Row,key:string,n:Capture){
  if(kind==="symbol"){
    const path=shape(expr,"rustc_span::sym::@name");
    const value=path&&scope.find(["rustc_span","sym",path.name])?.symbolValue;
    if(value!==undefined)return JSON.stringify(value);
  }else if(kind==="text"&&expr.length===5&&expr.slice(1).join("")===".into()"){
    const s=stringToken(expr[0]);
    if(s!==undefined)return JSON.stringify(s);
  }else if(kind==="convert"&&expr.join("")===n.OuterClass+"::"+key){
    return 'new Kind('+JSON.stringify(key)+')';
  }else if(expr[0]==="unreachable"&&scope.prelude(expr[0])&&expr[1]==="!"&&expr[2]==="("&&expr.at(-1)===")"){
    if(expr.length===4)return "unreachable()";
    const msg=expr.length===5?stringToken(expr[3]):undefined;
    if(msg!==undefined&&!/[{}]/.test(msg))return "unreachable("+JSON.stringify(msg)+")";
  }
  throw SyntaxError("unsupported unit variant in "+kind);
}

type Header=NonNullable<ReturnType<typeof signature>>;
function forward(scope:RecordScope,h:Header,routes:Map<string,Route>,n:Capture,category:boolean){
  const {id,kind,params,body}=h;
  const arms=receiverMatch(body,kind==="visit"?"wildcard-field":undefined);
  if(!arms)throw SyntaxError("expected a receiver match in "+id);
  const arities=new Map<string,number>(),cases=new Map<string,string>();
  const omitted=[...routes.values()].filter(r=>!arms.has(r.key));
  if(omitted.some(r=>!r.empty))throw SyntaxError("incomplete dispatch in "+id);
  let binding:string|undefined;
  for(const [key,arm] of arms){
    const dest=routes.get(key);
    if(!dest||!!dest.binding!==!!arm.local)throw SyntaxError("invalid payload for "+key);
    const {local}=arm;
    let result:string;
    if(local==="_"){
      if(kind!=="visit"||!shape(arm.expr,"@cb(self)",{cb:params[0].name}))
        throw SyntaxError("expected a direct callback for "+key);
      result=params[0].name+"(this)";
    }else if(local){
      if(binding&&local!==binding||params.some(p=>p.name===local))throw SyntaxError("inconsistent match bindings");
      binding=local;
      let expr=arm.expr;
      const tag=n.OuterClass+"."+key;
      if(kind==="convert"){
        if(expr.slice(0,4).join("")!==n.OuterClass+"::"+key+"("||groupEnd(expr,3)!==expr.length)
          throw SyntaxError("mismatched result constructor in "+id);
        expr=expr.slice(4,-1);
      }else if(kind==="suggest"){
        if(expr.slice(-7).join("")!==".map("+n.OuterClass+"::"+key+")")throw SyntaxError("invalid option mapping");
        expr=expr.slice(0,-7);
      }else if(kind==="pairs"||kind==="text"){
        if(expr.slice(-4).join("")!==".into()")throw SyntaxError("expected a borrowed or owned slice");
        expr=expr.slice(0,-4);
      }
      if(kind==="visit"){
        const cb=params[0].name;
        const pass=shape(expr,"@v.@method(|@inner| @cb(Self::@key(@inner)))",{v:local,method:id,cb,key});
        if(!pass||pass.inner===cb||local===cb)
          throw SyntaxError("mismatched callback forwarding in "+key);
        arities.set(key,1);
        const inner=typeName(pass.inner);
        if(["Self","item"].includes(inner))throw SyntaxError("shadowed variant callback");
        result=local+"."+id+"("+inner+" => "+cb+"(item(Self."+key+", "+inner+")))";
      }else{
        const args=callArgs(expr,local,id,params,kind==="pairs"||kind==="chars");
        arities.set(key,args.length);
        const call=local+"."+id+"("+args.join(", ")+")";
        result=kind==="convert"?"from("+tag+", "+call+")":kind==="suggest"?"map("+call+", "+tag+")":call;
      }
    }else{
      result=fallback(scope,kind,arm.expr,key,n);
    }
    cases.set(key,result);
  }
  const reserved=["Self","item","map","from","unreachable",n.Outer,n.OuterClass];
  if(!binding||reserved.includes(binding)||params.some(p=>reserved.includes(p.name)))
    throw SyntaxError("invalid dispatch receiver");
  const branches=Array.from(cases,([key,result])=>"Self."+key+"("+binding+") ? "+result+" :");
  branches.push("unreachable();");
  const self=category?"":"Self = "+n.Outer+", ";
  const setup="const "+self+binding+" = this.v0"+(category?"!":"")+";";
  return {code:setup+"\nreturn "+branches.join("\n    "),arities};
}

function memberRows(scope:RecordScope,name:string){
  const rows:{row:Row;start:number}[]=[];
  for(const d of scope.source().implementations){
    if(d.row.slice(d.start,d.start+3).join(" ")!=="impl "+name+" {")continue;
    if(!metadata(d.attrs))throw SyntaxError("unknown enum impl attribute");
    for(let i=d.start+3;i<d.row.length-1;){
      const attrs=attributes(d.row,i),access=visibility(d.row,attrs.end);
      const end=itemEnd(d.row,access.end);
      if(end<=i)throw SyntaxError("invalid member in "+name);
      if(access.scope==="pub"&&metadata(attrs.attrs)&&d.row[access.end]==="fn")
        rows.push({row:d.row.slice(i,end),start:access.end-i});
      i=end;
    }
  }
  return rows;
}

export function dispatch(scope:RecordScope,n:Capture,category:boolean):Dispatch{
  const name=category?n.OuterClass:n.Outer;
  const table=payloads(scope,name);
  const methods=new Map<Flavor,Delegate>(),source:Row=[];
  for(const {row,start} of memberRows(scope,name)){
    const h=signature(row.slice(start),n,category);
    if(!h)continue;
    const {id,kind,params,result}=h;
    let body:string,arities=new Map<string,number>();
    if(kind==="empty"){
      const call=shape(h.body,"self.@method(@a,@b).is_empty()");
      if(!call||call.method!==methods.get("pairs")?.id||call.a!==params[0].name||call.b!==params[1].name)continue;
      body="return this."+call.method+"("+call.a+", "+call.b+").length === 0;";
    }else{
      const f=forward(scope,h,table.routes,n,category);
      body=f.code;arities=f.arities;
    }
    if(methods.has(kind)||["tag","v0","constructor"].includes(id))throw SyntaxError("conflicting dispatch "+id);
    const header=id+"("+params.map(p=>p.name+((kind==="chars"||kind==="pairs")&&p.type==="bool"?
      " = false":": "+p.type)).join(", ")+"): "+result;
    methods.set(kind,{id,kind,params,result,arities,code:header+" {\n"+indent(body)+"\n}"});
    source.push(row.join(" "));
  }
  const required:Flavor[]=category?["symbol","suggest","info","default","pairs","chars","empty"]:["text","convert","validate","write","visit"];
  for(const kind of required)if(!methods.has(kind))throw SyntaxError("missing "+kind+" delegation in "+name);
  const carrier=category?"Kind":"Item";
  const init=category?[
    "    constructor(readonly tag: str, id?: str, m?: Make) {",
    "        this.v0 = m ? {",
    ...required.filter(k=>k!=="symbol"&&k!=="empty").map(k=>{
      const method=methods.get(k)!.id;
      return "            "+method+": m."+method+"(id!),";
    }),
    "            "+n.label+": () => id!, variant: this,",
    "        } : null;"
  ]:[
    "    constructor(readonly tag: str, c: Classes, row: Row, emit: Emit) {",
    "        this.v0 = new Reg(c, row, this, emit);"
  ];
  const code=[
    table.ts,
    "export type "+name+" = "+carrier+";",
    ...(category?["const Self = "+name+";"]:[]),
    "class "+carrier+" {",
    "    readonly v0;",
    ...init,
    "    }",
    ...[...methods.values()].map(m=>indent(m.code)),
    "}"
  ];
  return {ts:code.join("\n"),routes:table.routes,methods,source:table.source+"\nimpl "+name+" { "+source.join(" ")+" }"};
}
