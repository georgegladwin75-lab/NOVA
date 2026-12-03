#!/usr/bin/env python3
"""Resumable QLoRA baseline for NOVA, including structured tool-call targets."""
import argparse
import json
from pathlib import Path

import torch
from datasets import Dataset
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    BitsAndBytesConfig,
    DataCollatorForSeq2Seq,
    Trainer,
    TrainingArguments,
)


def read_examples(path: Path):
    rows = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, start=1):
            if not raw.strip():
                continue
            item = json.loads(raw)
            if not isinstance(item, dict) or not isinstance(item.get("messages"), list):
                raise ValueError(f"Invalid messages format on line {line_number}")
            rows.append({"messages": item["messages"], "tools": item.get("tools") or None})
    if not rows:
        raise ValueError("Training dataset is empty")
    return rows


def build_features(examples, tokenizer, max_length):
    """Create one assistant-only target per assistant turn, including tool calls."""
    features = []
    for example in examples:
        messages, tools = example["messages"], example["tools"]
        for target_index, target in enumerate(messages):
            if target.get("role") != "assistant":
                continue
            context = messages[:target_index]
            if not any(message.get("role") == "user" for message in context):
                continue

            prompt_ids = tokenizer.apply_chat_template(
                context,
                tools=tools,
                tokenize=True,
                add_generation_prompt=True,
            )
            full_ids = tokenizer.apply_chat_template(
                messages[:target_index + 1],
                tools=tools,
                tokenize=True,
                add_generation_prompt=False,
            )
            # The target begins immediately after the generation prompt.
            target_ids = full_ids[len(prompt_ids):]
            if not target_ids:
                continue
            if len(target_ids) >= max_length:
                target_ids = target_ids[:max_length]
                prompt_ids = []
            else:
                prompt_ids = prompt_ids[-(max_length - len(target_ids)):]
            input_ids = prompt_ids + target_ids
            features.append({
                "input_ids": input_ids,
                "attention_mask": [1] * len(input_ids),
                "labels": ([-100] * len(prompt_ids)) + target_ids,
            })

    if not features:
        raise ValueError("No assistant targets could be tokenized; check chat template and dataset")
    return features


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default="training/data/starter.jsonl")
    parser.add_argument("--model", default="Qwen/Qwen2.5-7B-Instruct")
    parser.add_argument("--output", default="./nova-7b-adapter")
    parser.add_argument("--max-length", type=int, default=1024)
    parser.add_argument("--epochs", type=float, default=1.0)
    parser.add_argument("--resume-from-checkpoint", default=None)
    parser.add_argument("--min-examples", type=int, default=100)
    parser.add_argument("--allow-small-dataset", action="store_true",
                        help="Override the 100-example safety guard for pipeline smoke tests only")
    args = parser.parse_args()

    if not torch.cuda.is_available():
        raise SystemExit(
            "A CUDA GPU is required for this 7B QLoRA baseline. "
            "Use a GPU notebook runtime; CPU training is not practical."
        )

    tokenizer = AutoTokenizer.from_pretrained(args.model, use_fast=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"

    examples = read_examples(Path(args.data))
    if len(examples) < args.min_examples and not args.allow_small_dataset:
        raise SystemExit(
            f"Refusing to train on only {len(examples)} examples. "
            f"Add a reviewed dataset with at least {args.min_examples} examples, "
            "or pass --allow-small-dataset for a non-production smoke test."
        )
    features = build_features(examples, tokenizer, args.max_length)
    tokenized = Dataset.from_list(features)

    use_bf16 = torch.cuda.is_bf16_supported()
    compute_dtype = torch.bfloat16 if use_bf16 else torch.float16
    quantization = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=compute_dtype,
        bnb_4bit_use_double_quant=True,
    )

    model = AutoModelForCausalLM.from_pretrained(
        args.model,
        quantization_config=quantization,
        device_map="auto",
        torch_dtype=compute_dtype,
    )
    model.config.use_cache = False
    model = prepare_model_for_kbit_training(
        model,
        use_gradient_checkpointing=True,
    )
    lora = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=[
            "q_proj", "k_proj", "v_proj", "o_proj",
            "gate_proj", "up_proj", "down_proj",
        ],
    )
    model = get_peft_model(model, lora)
    model.print_trainable_parameters()

    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    training = TrainingArguments(
        output_dir=str(output),
        num_train_epochs=args.epochs,
        per_device_train_batch_size=1,
        gradient_accumulation_steps=8,
        learning_rate=2e-4,
        logging_steps=1,
        save_strategy="steps",
        save_steps=25,
        save_total_limit=2,
        optim="paged_adamw_8bit",
        fp16=not use_bf16,
        bf16=use_bf16,
        gradient_checkpointing=True,
        gradient_checkpointing_kwargs={"use_reentrant": False},
        report_to="none",
        remove_unused_columns=False,
        dataloader_pin_memory=True,
    )
    trainer = Trainer(
        model=model,
        args=training,
        train_dataset=tokenized,
        data_collator=DataCollatorForSeq2Seq(
            tokenizer=tokenizer,
            padding=True,
            label_pad_token_id=-100,
        ),
        tokenizer=tokenizer,
    )
    trainer.train(resume_from_checkpoint=args.resume_from_checkpoint)
    trainer.model.save_pretrained(output / "adapter")
    tokenizer.save_pretrained(output / "adapter")
    print(f"Adapter saved to: {output / 'adapter'}")
    print("This is a training artifact, not a deployed NOVA model endpoint.")


if __name__ == "__main__":
    main()
