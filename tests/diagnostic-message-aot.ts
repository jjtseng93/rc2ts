import {Message} from "../output/rustc_macros/src/diagnostics/message";
import {Span,TokenStream} from "../src/host-api";
const field_map=new Map<string,{ident:string;tokens:TokenStream}>();
const token=new TokenStream("ty");
for(const s of ["r#type","kind","name"])field_map.set(s,{ident:s,tokens:token});
const used_fields=new Set<string>();
const message_span=new Span(2),attr=new Span();
const value="🦀 { $kind ->\n    [0] { $name }\n   *[other] { $absent }\n}\n    .help = { $type }";
const msg=Message.new(attr,message_span,value,field_map,used_fields);
console.log(msg.diag_message().source);
for(const s of used_fields)console.log(s);
for(const d of message_span.diagnostics)console.log(d.message,d.helps.join(","));
const second=new Span(1),set=new Set<string>();
const nested="{ $kind ->\n    [x] { $name ->\n        [a] { $type }\n       *[b] { TEST($indirect) }\n    }\n   *[y] { $kind }\n}";
Message.new(attr,second,nested,field_map,set);
for(const id of set)console.log(id);
console.log(second.diagnostics.length);
import {format_diag_message} from "../output/rustc_errors/src/formatting";
const vars=new Map([["count",{ident:"count",tokens:token}]]);
const source=Message.new(attr,new Span(),"expected lifetime {$count ->\n    [1] parameter\n   *[other] parameters\n}",vars,new Set());
for(const n of [1,2]){
  const line=format_diag_message({inline:source.value},new Map([["count",n]]));
  if(line!==(n===1?"expected lifetime parameter":"expected lifetime parameters"))throw Error(line);
}
