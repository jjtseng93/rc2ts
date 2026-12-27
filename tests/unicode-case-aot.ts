import {is_upper_camel_case,to_upper_camel_case} from "../output/rustc_lint/src/nonstandard_style.case";
for(const text of ["abcd","ßß","🦀_🎁","ΦΙΛΟΣ_ΦΙΛΟΣ","ǇǊaaǈǊaǄooo"])console.log(text,is_upper_camel_case(text),to_upper_camel_case(text));
