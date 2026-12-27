import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {stringToken} from "./record-code";

// A single primary span and a literal #[diag] are sufficient to inline
// the derive's payload. Labels, interpolation and children need more code.
export function primarySpan(scope:RecordScope,path:string[],span:RecordScope|undefined){
  const binding=scope.find(path);
  if(binding?.name!==path.at(-1)||!binding?.owner.local||binding.kind!=="struct"||!span)
    throw SyntaxError("unverified diagnostic type");
  const decl=binding.owner.source().items.get(binding.name);
  const attr=decl?.attrs[1],body=decl?.row.slice(decl.start);
  if(!decl||decl.attrs.length!==2||decl.attrs[0].join("")!=="derive(Diagnostic)"||attr?.length!==4||
    attr[0]!=="diag"||attr[1]!=="("||attr[3]!==")"||!body||
    !["pub","pub(crate)"].some(vis=>shape(body,"struct @id { #[primary_span] "+vis+" span: Span, }"))||
    binding.owner.find(["Span"])?.owner!==span)throw SyntaxError("unverified diagnostic body");
  const text=stringToken(attr[2]);
  if(!text||/[{}]/.test(text))throw SyntaxError("unverified diagnostic text");
  return JSON.stringify(text);
}
