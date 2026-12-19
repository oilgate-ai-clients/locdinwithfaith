import type { Ref } from "react";
import { TextInput, type TextInputInstance, type TextInputProps } from "react-native";

import { cn } from "@/lib/utils";

interface InputProps extends TextInputProps {
  className?: string;
  ref?: Ref<TextInputInstance>;
}

export function Input({ className, ref, ...props }: InputProps) {
  return (
    <TextInput
      ref={ref}
      className={cn(
        "min-h-[44px] rounded-control border-hairline border-foreground/20 bg-input px-4 py-3 font-body text-base text-foreground placeholder:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
