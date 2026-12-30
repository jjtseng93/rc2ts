import {Groups} from "./source-groups";
import {identifierToken} from "./rust-tokens";

// The iterator supplies one item at a time. The text and scalar backends
// erase shared references, so both |x| and |&x| bind the item itself.
export function mapClosure(g:Groups,row:string[]){
  if(!(g instanceof Groups)||!Array.isArray(row))throw TypeError("expected closure tokens");
  const borrowed=row[1]==="&",at=borrowed?2:1,name=row[at];
  if(row[0]!=="|"||!identifierToken(name)||row[at+1]!=="|"||row.length<at+3)
    throw SyntaxError("expected a single map closure argument");
  const body=row.length===at+3&&row[at+2].startsWith("{")?g.body(row[at+2]):row.slice(at+2);
  if(!body.length||body.includes(";"))throw SyntaxError("expected a map expression");
  return {name,body,borrowed};
}
