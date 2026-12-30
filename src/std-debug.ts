// Debug strings escape controls rather than treating command-line arguments
// as a second format string. Printable Unicode, including spaces, stays intact.
export function $quoted(s:string){
    let result='"';
    for(const c of s){
        if(c==='"'||c==="\\")result+="\\"+c;
        else if(c==="\0")result+="\\0";
        else if(c==="\t")result+="\\t";
        else if(c==="\n")result+="\\n";
        else if(c==="\r")result+="\\r";
        else if(c!==" "&&/[\p{C}\p{Z}\p{Grapheme_Extend}]/u.test(c))result+="\\u{"+c.codePointAt(0)!.toString(16)+"}";
        else result+=c;
    }
    return result+'"';
}
export function $debug(items:readonly (string|number|boolean)[]){
    const parts:string[]=[];
    for(const item of items)parts.push(typeof item==="string"?$quoted(item):String(item));
    return "["+parts.join(", ")+"]";
}
