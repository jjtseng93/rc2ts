import approvals from "./similarity-reviews.json";
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {visibility} from "./use";
import {similarity} from "./similarity";
import {withoutNativeLibrary} from "./argument-prelude";

export type Review={
  file:string;rules:string[];sourceHash:string;outputHash:string;
  comparedScore:number;approved:boolean;
};
export type FileScore={score:number;rawScore:number;review?:Review};

// Match declarations in both token streams. Do not replace words in fields,
// strings, attributes or comments. Visibility restrictions remain in Rust.
function compareDeclarations(rs:string,ts:string){
  const offsets:number[]=[],r=rustTokens(rs,false,offsets),t=rustTokens(ts);
  const rules=new Set<string>();
  let i=0,j=0,end=0,source="";
  function replace(at:number,to:string){
    rules.add(r[at]+"/"+to);
    source+=rs.slice(end,offsets[at])+to;
    end=offsets[at]+r[at].length;
  }
  // This dictionary currently covers modules of unit structs only. Fail
  // closed for any extra runtime item or a changed constructor shape.
  while(i<r.length){
    if(r[i]==="#"){
      const attr=r[i+1]==="!"?i+2:i+1;
      if(r[attr]!=="[")return;
      i=groupEnd(r,attr);
      continue;
    }
    const {end:keyword}=visibility(r,i);
    if(r[keyword]!=="struct"||!identifierToken(r[keyword+1])||r[keyword+2]!==";")return;
    if(r[i]==="pub"&&t[j]==="export"){replace(i,"export");j++;}
    if(t[j]!=="class"||t[j+1]!==r[keyword+1]||t[j+2]!=="{"||t[j+3]!=="}")return;
    replace(keyword,"class");
    i=keyword+3;j+=4;
  }
  if(j!==t.length||!rules.size)return;
  return {rules:[...rules],comparedScore:similarity(source+rs.slice(end),ts)};
}

// The approvals are data, never a switch in the translator. A changed
// source, result, rule set or relative path requires another review.
export function fileSimilarity(path:string,rs:string,output:string):FileScore{
  const ts=withoutNativeLibrary(output);
  const rawScore=similarity(rs,ts),plain={score:rawScore,rawScore};
  if(rawScore>=0.6)return plain;
  let candidate;
  try{candidate=compareDeclarations(rs,ts);}
  catch(error){if(error instanceof SyntaxError)return plain;throw error;}
  if(!candidate||candidate.comparedScore<=rawScore)return plain;
  const {rules,comparedScore}=candidate;
  const file=path.replaceAll("\\","/");
  const sourceHash=Bun.CryptoHasher.hash("sha256",rs,"hex");
  const outputHash=Bun.CryptoHasher.hash("sha256",output,"hex");
  const approved=approvals.some(a=>a.file===file&&a.sourceHash===sourceHash&&a.outputHash===outputHash&&
    a.rules.length===rules.length&&a.rules.every((r,i)=>r===rules[i]));
  return {score:approved?comparedScore:rawScore,rawScore,review:{file,sourceHash,outputHash,rules,comparedScore,approved}};
}

export function reviewReport({rawScore,review}:FileScore){
  const pct=(n:number)=>(n*100).toFixed(2)+"%";
  return review?"（原始 "+pct(rawScore)+"，對照 "+pct(review.comparedScore)+"，"+(review.approved?"人工核准":"未核准")+"）":"";
}
