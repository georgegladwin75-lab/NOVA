#!/usr/bin/env python3
"""Evaluate a trained NOVA QLoRA adapter against held-out tool-use cases.

This is a lightweight structural test, not a substitute for human quality review.
"""
import argparse
import json
import re
import sys
from pathlib import Path


TOOL_CALL_RE = re.compile(r"<tool_call>\s*(.*?)\s*</tool_call>", re.DOTALL)


def parse_tool_calls(text):
    calls = []
    for raw in TOOL_CALL_RE.findall(text or ""):
        try:
            item = json.loads(raw)
            if not isinstance(item, dict):
                continue
            arguments = item.get("arguments", {})
            if isinstance(arguments, str):
                arguments = json.loads(arguments)
            if isinstance(arguments, dict):
                calls.append({"name": item.get("name"), "arguments": arguments})
        except (json.JSONDecodeError, TypeError):
            continue
    return calls


def check_case(case, generated):
    calls = parse_tool_calls(generated)
    expected_tool = case.get("expected_tool")
    if expected_tool is None:
        return not calls, "expected no tool call" if not calls else "unexpected tool call"

    matching = [call for call in calls if call["name"] == expected_tool]
    if not matching:
        names = ", ".join(str(call["name"]) for call in calls) or "none"
        return False, f"expected {expected_tool}; generated {names}"

    expected_args = case.get("expected_arguments", {})
    for key, expected in expected_args.items():
        if not any(call["arguments"].get(key) == expected for call in matching):
            return False, f"{expected_tool}.{key} did not match expected value {expected!r}"
    return True, f"correct tool {expected_tool} and required arguments"


def self_test():
    valid = '<tool_call>{"name":"propose_phone_action","arguments":{"kind":"timer","seconds":300}}</tool_call>'
    ok, _ = check_case(
        {"expected_tool": "propose_phone_action",
         "expected_arguments": {"kind": "timer", "seconds": 300}},
        valid,
    )
    assert ok, "valid structured tool call was rejected"
    ok, _ = check_case({"expected_tool": None}, "I can help explain that.")
    assert ok, "plain response should pass a no-tool case"
    ok, _ = check_case({"expected_tool": "get_weather"}, "I will check the weather.")
    assert not ok, "missing tool call was incorrectly accepted"
    ok, _ = check_case({"expected_tool": None}, '<tool_call>{"name":"web_search","arguments":{"query":"x"}}</tool_call>')
    assert not ok, "unexpected tool call was incorrectly accepted"
    print("NOVA evaluation parser self-tests passed.")


def load_cases(path):
    cases = []
    with path.open("r", encoding="utf-8") as handle:
        for line_no, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                case = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{line_no}: invalid JSON: {exc}") from exc
            if not isinstance(case, dict) or not isinstance(case.get("messages"), list):
                raise ValueError(f"{path}:{line_no}: each case needs a messages array")
            if not isinstance(case.get("tools", []), list):
                raise ValueError(f"{path}:{line_no}: tools must be an array")
            if "expected_tool" not in case:
                raise ValueError(f"{path}:{line_no}: expected_tool is required (use null for no tool)")
            cases.append(case)
    if not cases:
        raise ValueError(f"No evaluation cases found in {path}")
    return cases


def evaluate(adapter, data, report, max_new_tokens):
    import torch
    from peft import AutoPeftModelForCausalLM
    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(str(adapter), use_fast=True)
    model = AutoPeftModelForCausalLM.from_pretrained(
        str(adapter), device_map="auto", torch_dtype="auto"
    )
    model.eval()
    results = []

    for case in load_cases(data):
        prompt = tokenizer.apply_chat_template(
            case["messages"],
            tools=case.get("tools") or None,
            tokenize=False,
            add_generation_prompt=True,
        )
        encoded = tokenizer(prompt, return_tensors="pt")
        device = model.get_input_embeddings().weight.device
        encoded = {key: value.to(device) for key, value in encoded.items()}
        with torch.inference_mode():
            output = model.generate(
                **encoded,
                max_new_tokens=max_new_tokens,
                do_sample=False,
                pad_token_id=tokenizer.pad_token_id or tokenizer.eos_token_id,
                eos_token_id=tokenizer.eos_token_id,
            )
        generated = tokenizer.decode(
            output[0][encoded["input_ids"].shape[1]:],
            skip_special_tokens=False,
        )
        passed, detail = check_case(case, generated)
        results.append({
            "id": case.get("id", "unnamed"),
            "passed": passed,
            "detail": detail,
            "generated": generated[:4000],
        })
        print(f"{'PASS' if passed else 'FAIL'} {results[-1]['id']}: {detail}")

    passed_count = sum(item["passed"] for item in results)
    summary = {
        "adapter": str(adapter),
        "dataset": str(data),
        "passed": passed_count,
        "total": len(results),
        "accuracy": passed_count / len(results),
        "results": results,
    }
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Structural tool-use score: {passed_count}/{len(results)} ({summary['accuracy']:.1%})")
    print(f"Report: {report}")
    return 0 if passed_count == len(results) else 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--adapter", help="Directory containing a trained PEFT adapter")
    parser.add_argument("--data", default="training/eval/tool-use.jsonl")
    parser.add_argument("--report", default="evaluation-results/nova-eval.json")
    parser.add_argument("--max-new-tokens", type=int, default=256)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--validate-data", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        self_test()
        return 0
    if args.validate_data:
        cases = load_cases(Path(args.data))
        print(f"Validated {len(cases)} NOVA evaluation cases.")
        return 0
    if not args.adapter:
        parser.error("--adapter is required unless --self-test is used")
    return evaluate(Path(args.adapter), Path(args.data), Path(args.report), args.max_new_tokens)


if __name__ == "__main__":
    raise SystemExit(main())
