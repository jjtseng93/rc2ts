export const text={
  trim(text:string){
    // ECMAScript additionally trims U+FEFF and omits U+0085. All Unicode
    // White_Space scalars currently fit in one UTF-16 code unit.
    if(!text.includes("\u0085")&&!text.includes("\uFEFF"))return text.trim();
    let lo=0,hi=text.length;
    while(lo<hi&&/\p{White_Space}/u.test(text[lo]))lo++;
    while(lo<hi&&/\p{White_Space}/u.test(text[hi-1]))hi--;
    return text.slice(lo,hi);
  },
  split_once(text:string,pattern:string):[string,string]|null{
    const i=text.indexOf(pattern);
    return i<0?null:[text.slice(0,i),text.slice(i+pattern.length)];
  },
};
