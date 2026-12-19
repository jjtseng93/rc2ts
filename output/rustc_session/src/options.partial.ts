import { Option, bool, str, matches, Some, None } from "../../../src/option";

export function parse_bool(slot: [bool], v: Option<str>): bool {
    if (matches(v, Some("y"), Some("yes"), Some("on"), Some("true"), None)) {
        slot[0] = true;
        return true;
    }
    if (matches(v, Some("n"), Some("no"), Some("off"), Some("false"))) {
        slot[0] = false;
        return true;
    }
    return false;
}

export function parse_opt_bool(slot: [Option<bool>], v: Option<str>): bool {
    if (matches(v, Some("y"), Some("yes"), Some("on"), Some("true"), None)) {
        slot[0] = Some(true);
        return true;
    }
    if (matches(v, Some("n"), Some("no"), Some("off"), Some("false"))) {
        slot[0] = Some(false);
        return true;
    }
    return false;
}
