// Generated sysroot metadata. Macro definitions remain Rust source.
export default {
  "macros": [
    {
      "name": "print",
      "source": "macro_rules! print {\n    ($($arg:tt)*) => {{\n        $crate::io::_print($crate::format_args!($($arg)*));\n    }};\n}"
    },
    {
      "name": "println",
      "source": "macro_rules! println {\n    () => {\n        $crate::print!(\"\\n\")\n    };\n    ($($arg:tt)*) => {{\n        $crate::io::_print($crate::format_args_nl!($($arg)*));\n    }};\n}"
    },
    {
      "name": "eprint",
      "source": "macro_rules! eprint {\n    ($($arg:tt)*) => {{\n        $crate::io::_eprint($crate::format_args!($($arg)*));\n    }};\n}"
    },
    {
      "name": "eprintln",
      "source": "macro_rules! eprintln {\n    () => {\n        $crate::eprint!(\"\\n\")\n    };\n    ($($arg:tt)*) => {{\n        $crate::io::_eprint($crate::format_args_nl!($($arg)*));\n    }};\n}"
    }
  ],
  "paths": [
    {
      "path": "io",
      "kind": "Mod",
      "id": "std::io"
    },
    {
      "path": "io::_print",
      "kind": "Fn",
      "id": "std::io::stdio::_print"
    },
    {
      "path": "format_args",
      "kind": "Macro",
      "id": "core::macros::builtin::format_args"
    },
    {
      "path": "print",
      "kind": "Macro",
      "id": "std::macros::print"
    },
    {
      "path": "format_args_nl",
      "kind": "Macro",
      "id": "core::macros::builtin::format_args_nl"
    },
    {
      "path": "io::_eprint",
      "kind": "Fn",
      "id": "std::io::stdio::_eprint"
    },
    {
      "path": "eprint",
      "kind": "Macro",
      "id": "std::macros::eprint"
    }
  ]
};
