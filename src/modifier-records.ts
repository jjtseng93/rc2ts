// Typed option records: Rust maps a string to a tagged payload, then mutates
// independent Option<bool> fields through tuple-pattern arms. Enum.value is
// readonly; rebuild that payload *after* a successful write (including false).
import {ensure} from "./body-inputs";
import {literal as character} from "./byte-scans";
import {binding} from "./host-project";
import type {Row} from "./item-syntax";
import {strings} from "./libpath-inputs";
import {MethodSyntax} from "./method-syntax";
import {format,modifierArms,optionArms} from "./modifier-arms";
import {modifierInputs} from "./modifier-inputs";
import {indent} from "./record-code";
import {recordDeclarations,type RecordIndex} from "./record-index";
import {metadata,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {splitFunction} from "./split-record";

function header(row:Row,n:Capture){
  const {tokens,values:[key,suffix]}=strings(row);
  ensure(shape(tokens,`
    pub(crate) fn @entry(@dcx:&@diag,@optsArg:&@opts,@featureArg:&@features,@args:&getopts::Matches,)->Vec<@record>{
      let @cx=@context{@dcx,@unstable:@optsArg.@enabled,@isNightly:@featureArg.@nightly(),};
      @args.opt_strs("*").into_iter().map(|@value|@parse(&@cx,&@value)).collect()
    }
    struct @context<'@region>{@dcx:&'@region @diag,@unstable:bool,@isNightly:bool,}
    impl @context<'_>{
      fn @guard(&self,@message:&str,@night:&str,@stable:&str){
        if self.@unstable{return;}
        let @suffix=if self.@isNightly{@night}else{@stable};
        self.@dcx.@fatal(format!("*"));
      }
    }`,n)&&JSON.parse(suffix)==="{"+n.message+"}{"+n.suffix+"}","invalid option parser context");
  const {entry,dcx,diag,optsArg,opts,featureArg,features,args,record,cx,context,enabled,
    nightly,value,parse,unstable,isNightly,guard,message,night,stable,fatal}=n;
  return [
    "export function "+entry+"(","    "+dcx+": "+diag+", "+optsArg+": "+opts+",",
    "    "+featureArg+": "+features+", "+args+": getopts.Matches,",
    "): Vec<"+record+"> {",
    "    const "+cx+" = new "+context+"("+dcx+", "+optsArg+"."+enabled+", "+featureArg+"."+nightly+"());",
    "    return "+args+".opt_strs("+key+").map("+value+" => "+parse+"("+cx+", "+value+"));","}","",
    "class "+context+" {","    constructor(readonly "+dcx+": "+diag+", readonly "+unstable+
      ": bool, readonly "+isNightly+": bool) {}","",
    "    "+guard+"("+message+": str, "+night+": str, "+stable+": str) {",
    "        if (this."+unstable+") return;",
    "        const "+n.suffix+" = this."+isNightly+" ? "+night+" : "+stable+";",
    "        this."+dcx+"."+fatal+"("+message+" + "+n.suffix+");","    }","}",
  ];
}

function parser(row:Row,n:Capture){
  const start=row.indexOf("map_or")+2,end=groupEnd(row,start-1)+1;
  const tail=row.slice(end),split=tail.indexOf("split")+2,separator=character(tail[split]);
  tail[split]="'*'";
  const {tokens,values:[empty]}=strings(tail);
  ensure(shape(row.slice(0,start),`
    fn @parse(@cx:&@context<'_>,@value:&str)->@record{
      let @parts{@kind,@list,@name,@alias}=@split(@value);
      let @kind=@kind.map_or(`,n)&&shape(row.slice(start,start+2),"@enum::",n)&&shape(tokens,`
      let mut @lib=@record{@name:@name.to_owned(),@alias:@alias.map(str::to_owned),@kind,@flag:None,};
      if let Some(@list)=@list{
        for @modifier in @list.split('*'){@apply(@cx,@modifier,&mut @lib);}
      }
      if @lib.@name.is_empty(){@cx.@dcx.@fatal("*");}
      @lib
    }`,n),"invalid modification loop");
  const {parse,cx,context,value,record,kind,list,name,alias,split:fn,lib,flag,modifier,apply,dcx,fatal}=n;
  return (deps:ReturnType<typeof modifierInputs>)=>{
    const {lines,fallback}=optionArms(new MethodSyntax(row.slice(start,end)),deps.tags,n);
    return [
      "function "+parse+"("+cx+": "+context+", "+value+": str): "+record+" {",
      "    const { "+kind+", "+list+", "+name+", "+alias+" } = "+fn+"("+value+");",
      "    let $"+kind+": "+n.enum+"Value;",
      '    if (typeof '+kind+' === "string") {',"        switch ("+kind+") {",indent(indent(indent(lines.join("\n")))),
      "        }","    } else {","        $"+kind+" = "+fallback+";","    }",
      deps.factory?"    const "+lib+" = "+record+"("+name+", "+alias+", $"+kind+", None);":
        "    const "+lib+": "+record+" = { "+name+", "+alias+", "+kind+": $"+kind+", "+flag+": None };",
      '    if (typeof '+list+' === "string") {',
      "        for (const "+modifier+" of "+list+".split("+separator+")) {",
      "            "+apply+"("+cx+", "+modifier+", "+lib+");","        }","    }",
      "    if (!"+lib+"."+name+".length) "+cx+"."+dcx+"."+fatal+"("+empty+");","    return "+lib+";","}",
    ];
  };
}

function modifier(row:Row,n:Capture){
  const start=row.lastIndexOf("match"),end=groupEnd(row,start+1)+1;
  const {tokens,values:[yes,no,error,duplicate]}=strings(row.slice(0,end));
  ensure(shape(tokens,`
    fn @apply(@cx:&@context<'_>,@modifier:&str,@lib:&mut @record){
      let @dcx=@cx.@dcx;
      let (@modifier,@value)=match @modifier.split_at_checked(1){
        Some(("*",@rest))=>(@rest,true),Some(("*",@rest))=>(@rest,false),
        _=>@cx.@dcx.@fatal("*",),
      };
      let @assign=|@opt:&mut Option<bool>|{
        if @opt.is_some(){let @msg=format!("*");@dcx.@fatal(@msg)}
        *@opt=Some(@value);
      };
      match(@modifier,&mut @lib.@kind){`,n)&&yes!==no&&
      [yes,no].every(x=>Buffer.byteLength(JSON.parse(x))===1),"invalid signed modification");
  const {apply,cx,context,modifier,lib,record,dcx,fatal,value,assign,opt,msg,kind}=n;
  return (deps:ReturnType<typeof modifierInputs>)=>[
    "function "+apply+"("+cx+": "+context+", $"+modifier+": str, "+lib+": "+record+") {",
    "    const "+dcx+" = "+cx+"."+dcx+";",
    "    if ($"+modifier+"[0] !== "+yes+" && $"+modifier+"[0] !== "+no+") {",
    "        return "+cx+"."+dcx+"."+fatal+"("+error+");","    }",
    "    const "+modifier+" = $"+modifier+".slice(1), "+value+" = $"+modifier+"[0] === "+yes+";",
    "    const "+assign+" = ("+opt+": Option<bool>) => {","        if ("+opt+" !== None) {",
    "            const "+msg+" = "+format(duplicate,modifier)+";","            "+dcx+"."+fatal+"("+msg+");","        }",
    "        return Some("+value+");","    };","    const "+kind+" = "+lib+"."+kind+".value;",
    "    switch ("+modifier+") {",indent(indent(modifierArms(new MethodSyntax(row.slice(end)),deps.tags,n).join("\n"))),
    "    }","}",
  ];
}

export function modifierRecords(tokens:Row,ctx:RecordIndex){
  const row=tokens.filter(t=>!t.startsWith("//")),src=recordDeclarations(row);
  const [entry,context,parse,apply,parts,split]=[...src.items.values()],n:Capture=Object.create(null);
  ensure(src.items.size===6&&src.implementations.length===1&&
    [...src.uses.flat(),...entry.row,...context.row,...src.implementations[0].row,...parse.row,...apply.row,...parts.row,...split.row].join(" ")===row.join(" ")&&
    row.join(" ")===ctx.scope.source().tokens.join(" "),"unexpected option parser items");
  const top=header([...entry.row,...context.row,...src.implementations[0].row],n);
  const option=parser(parse.row,n),change=modifier(apply.row,n);
  ensure(!parts.vis&&metadata(parts.attrs)&&shape(parts.row.slice(parts.start),`
    struct @parts<'@life>{@kind:Option<&'@life str>,@list:Option<&'@life str>,@name:&'@life str,@alias:Option<&'@life str>,}
  `,n)&&split.row[1]===n.split,"invalid option parts");
  for(const id of Object.values(n))binding(id);
  const {kind,list,name,alias}=n;
  const names=[n.entry,n.context,n.parse,n.apply,n.parts,n.split,n.enum,n.record,n.features,n.opts,n.diag,n.enum+"Value",
    n.cx,n.dcx,n.optsArg,n.featureArg,n.args,n.value,n.modifier,n.lib,n.assign,n.opt,n.msg,kind,list,name,alias,n.message,n.suffix,n.night,n.stable,
    "str","bool","Option","None","Some","Vec","match","getopts"];
  ensure(new Set(names).size===names.length,"conflicting modifier identifiers");
  const deps=modifierInputs(ctx,n);
  const fields=new Map([[kind,true],[list,true],[name,false],[alias,true]]);
  const fn=splitFunction(ctx.scope,split.row,n.parts,fields);
  // Attach notes to the item that consumes them. The split helper already
  // interleaves its own original notes with the corresponding let statements.
  const before=(id:string)=>row.findIndex((v,i)=>v==="fn"&&row[i+1]===id);
  const docs:Row=[],contextDocs:Row=[],optionDocs:Row=[],modifierDocs:Row=[];
  let pos=0;
  const bound=[row.indexOf("impl"),before(n.parse),before(n.apply),row.length-parts.row.length-split.row.length];
  for(const t of tokens){
    if(!t.startsWith("//")){pos++;continue;}
    const bucket=pos<=bound[0]?docs:pos<bound[1]?contextDocs:pos<bound[2]?optionDocs:pos<=bound[3]?modifierDocs:null;
    if(bucket)bucket.push(t.replace(/[\r\u2028\u2029]/g," "));
  }
  top.splice(top.findIndex(x=>x.startsWith("    "+n.guard+"(")),0,...contextDocs.map(indent));
  return [...deps.imports,"",...docs,...top,"",...optionDocs,...option(deps),"",...modifierDocs,...change(deps),"",
    "interface "+n.parts+" {",...[...fields].map(([id,v])=>"    "+id+": "+(v?"Option<str>":"str")+","),
    "}","",fn.replace("export function ","function "),""].join("\n");
}
