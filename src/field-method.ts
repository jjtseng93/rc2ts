import {groupEnd,tsName} from "./rust";

// A crate-visible method may constrain its builder through an associated
// type equality. Retain the declaration's paths until the caller is known.
export function builderActions(tokens:string[],start:number,end:number) {
  const actions:{name:string;owner:string;bound:string;trait:string;slot:string;dest:string;flags:string}[]=[];
  if (tokens[start+1]!=="<" || tokens[start+2]!=="'" || tokens[start+5]!=="'") return actions;
  const a=tokens[start+3],r=tokens[start+6],v=tokens[start+8],bound=tokens[start+10],owner=tokens[start+12];
  if (tokens.slice(start+1,start+17).join(" ")!=="< ' "+a+" , ' "+r+" , "+v+" : "+bound+" > "+owner+" < "+v+" > {")
    return actions;
  for (let j=start+17;j<end-1;j++) {
    if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
    if (tokens[j]!=="pub" || tokens.slice(j+1,j+5).join(" ")!=="( crate ) fn") continue;
    const name=tokens[j+5],b=tokens[j+7],trait=tokens[j+9],slot=tokens[j+17],dest=tokens[j+33],flags=tokens[j+43];
    if (![name,b,trait,slot,dest,flags].every(id=>!!id && /^[a-zA-Z_]\w*$/.test(id) && tsName(id)===id)) continue;
    const signature="< "+b+" : "+trait+" < ' "+a+" , ' "+r+" , "+slot+" = "+v+" > > ( self , "+
      tokens[j+25]+" : & mut "+b+" , "+tokens[j+31]+" : "+dest+" < ' "+r+" , "+v+" > , "+tokens[j+41]+" : "+flags+" , ) {";
    if (tokens.slice(j+6,j+47).join(" ")===signature) actions.push({name,owner,bound,trait,slot,dest,flags});
  }
  return actions;
}
