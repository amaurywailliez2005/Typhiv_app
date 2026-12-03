use typhive_core::grammar::*;

#[test]
fn parses_languagetool_response() {
    let body = r#"{"software":{"name":"LanguageTool"},"matches":[
      {"message":"Accord : « chats » est pluriel.","shortMessage":"","offset":10,"length":4,
       "replacements":[{"value":"sont"},{"value":"étaient"}],"rule":{"id":"AGREEMENT","category":{"id":"GRAMMAR"}}},
      {"message":"vide","offset":0,"length":0,"replacements":[],"rule":{"id":"X"}}]}"#;
    let m = parse_response(body).unwrap();
    assert_eq!(m.len(), 1);
    assert_eq!((m[0].offset, m[0].length, m[0].rule.as_str()), (10, 4, "AGREEMENT"));
    assert_eq!(m[0].replacements, vec!["sont", "étaient"]);
    assert!(parse_response("pas du json").is_err());
    assert!(valid_url("http://localhost:8081/v2/check") && !valid_url("ftp://x") && !valid_url("javascript:1"));
}
