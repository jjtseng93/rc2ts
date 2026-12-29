import {parts,top} from "./fragment";
import {groupEnd,identifierToken} from "./rust";
import {inside} from "./choice-head";
import {need} from "./traversal-model";
import type {Row} from "./item-syntax";

// Rust match arms with a block can omit the comma, including when a
// nested match is itself the tail expression of an outer match.
export function scalarArms(row:Row){
    const arms:{pattern:Row;guard:Row;body:Row}[]=[];
    for(let i=0;i<row.length;){
        const arrow=top(row,"=>",i);
        need(arrow<row.length,"scalar match separator");
        const head=row.slice(i,arrow),guard=top(head,"if");
        const start=arrow+1;
        const brace=row[start]==="match"?top(row,"{",start):start;
        const end=row[brace]==="{"?groupEnd(row,brace):top(row,",",start);
        arms.push({pattern:head.slice(0,guard),guard:head.slice(guard+1),body:row.slice(start,end)});
        i=end+Number(row[end]===",");
    }
    need(arms.length,"empty scalar match");
    return arms;
}
export type ValueExpr=(row:Row)=>string;

function keyPart(row:Row,expression:ValueExpr){
    const args=parts(row,"|").map(p=>{
        if(p.length===1&&["_","true","false"].includes(p[0]))return p[0];
        need(p.length===3&&p[1]==="::","scalar constant pattern");
        return expression(p);
    });
    return args.length===1?args[0]:"anyOf("+args.join(", ")+")";
}

// Match the two dimensions once, in order. An OR inside one slot is
// distinct from an OR of complete patterns.
export function tupleGuard(row:Row,expr:ValueExpr,pair:string){
    if(row.join("")==="_")return "";
    return parts(row,"|").map(part=>{
        const args=parts(inside(part,"("));
        need(args.length===2,"binary pattern");
        if(args.every(p=>p.join("")==="_"))return "";
        if(args[0].length===1&&identifierToken(args[0][0])&&args[0][0]!=="_"&&args[1].join("")==="_")return "";
        return pair+".is("+args.map(p=>keyPart(p,expr)).join(", ")+")";
    }).join(" || ");
}

export function scalarCase(row:Row,expr:ValueExpr,key:string){
    return parts(row,"|").map(part=>{
        if(part.join("")==="_")return "";
        const value=keyPart(part,expr);
        return value.startsWith("types.")?key+".eq("+value+")":key+" === "+value;
    }).join(" || ");
}
