import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chips, Field, LoadFailed, Loading, Nothing, Panel, Tag } from "@/components/admin";
import { StarRow } from "@/components/brand";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useAdmin } from "@/lib/admin-context";
import { combineLoadState, retryFailedSources } from "@/lib/admin-load-state";
import { readAllReviews, setReviewStatus } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dayParts, phoenixDayKey } from "@/lib/availability";
import type { ReviewRow } from "@/lib/db";
import { useWideStyle } from "@/lib/layout";
import { parseJson } from "@/lib/studio";
import { type ReviewMeta, SETTING } from "@/lib/studio-context";
import { useLoad } from "@/lib/use-load";

type Filter = "pending" | "approved" | "featured" | "hidden";

function dateOf(iso: string): string {
  const p = dayParts(phoenixDayKey(Date.parse(iso)));
  return `${p.month} ${p.day}, ${iso.slice(0, 4)}`;
}

function displayAuthor(name: string): string {
  const clean = name.trim();
  if (!clean) return "Verified client";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export default function ReviewsScreen() {
  const insets = useSafeAreaInsets();
  const admin = useAdmin();
  const auth = useAuth();
  const toast = useToast();
  const wide = useWideStyle(960);
  const reviews = useLoad(readAllReviews, []);
  const reviewsLoad = combineLoadState(reviews, admin);
  const meta = parseJson<ReviewMeta>(admin.settings[SETTING.reviewMeta], {});
  const [filter, setFilter] = useState<Filter>("approved");
  const [replying, setReplying] = useState<string | undefined>();
  const [reply, setReply] = useState("");
  const [savingReply, setSavingReply] = useState(false);

  const all = reviews.data ?? [];
  const groups: Record<Filter, ReviewRow[]> = {
    pending: all.filter((r) => r.status === "pending"),
    approved: all.filter((r) => r.status === "approved"),
    featured: all.filter((r) => r.status === "approved" && meta[r.id]?.featured),
    hidden: all.filter((r) => r.status === "rejected"),
  };

  async function attempt(action: () => Promise<void>, done: string): Promise<boolean> {
    try {
      await action();
      toast.show({ message: done, symbol: "checkmark.circle" });
      return true;
    } catch {
      toast.show({ message: "That could not be saved. Try again.", symbol: "exclamationmark.triangle" });
      return false;
    }
  }

  const setStatus = (r: ReviewRow, status: "approved" | "rejected") =>
    attempt(async () => {
      await setReviewStatus(r.id, status, auth.email);
      reviews.setData(all.map((x) => (x.id === r.id ? { ...x, status } : x)));
    }, status === "approved" ? "Review approved" : "Review hidden");

  const setMeta = (id: string, patch: { featured?: boolean; reply?: string }, done: string) => {
    if (reviewsLoad.blocked) return;
    return attempt(() => admin.saveSetting({ [SETTING.reviewMeta]: JSON.stringify({ ...meta, [id]: { ...meta[id], ...patch } }) }), done);
  };

  async function saveReply(id: string) {
    if (savingReply || reviewsLoad.blocked) return;
    setSavingReply(true);
    try {
      const ok = await setMeta(id, { reply: reply.trim() }, "Reply saved");
      if (ok) setReplying(undefined);
    } finally {
      setSavingReply(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerStyle={[wide, { paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32, gap: 12 }]}>
        <Chips
          label="Show"
          value={filter}
          onChange={setFilter}
          options={(["pending", "approved", "featured", "hidden"] as const).map((f) => ({
            value: f,
            label: reviewsLoad.blocked ? `${f[0].toUpperCase()}${f.slice(1)}` : `${f[0].toUpperCase()}${f.slice(1)} ${groups[f].length}`,
          }))}
        />
        {reviewsLoad.loading ? (
          <Loading />
        ) : reviewsLoad.failed ? (
          <LoadFailed what="Reviews" onRetry={() => retryFailedSources(reviews, admin)} />
        ) : groups[filter].length ? (
          groups[filter].map((r) => (
            <Panel key={r.id} className="gap-stack py-inset">
              <View className="flex-row items-center justify-between gap-item">
                <Text className="flex-1 font-body-semibold text-[17px] leading-[22px] text-card-foreground">{displayAuthor(r.author_name)}</Text>
                <View className="flex-row items-center gap-[6px]">
                  <StarRow rating={r.rating} size={14} />
                  <Text className="font-body-semibold text-[14px] text-primary">{r.rating}/5</Text>
                </View>
              </View>
              <Text className="text-[13px] leading-[18px] text-muted-foreground">{[r.service_name, dateOf(r.created_at)].filter(Boolean).join(" · ")}</Text>
              {meta[r.id]?.featured ? <Tag strong label="Featured" /> : null}
              {r.comment ? (
                <Text className="text-[15px] leading-[21px] text-card-foreground">{r.comment}</Text>
              ) : (
                <Text className="text-[14px] italic text-muted-foreground">Verified {r.rating}-star rating (no written comment).</Text>
              )}
              {meta[r.id]?.reply && replying !== r.id ? <Text className="text-[13px] leading-[18px] text-muted-foreground">Your reply: {meta[r.id]?.reply}</Text> : null}
              {replying === r.id ? (
                <View className="gap-stack">
                  <Field label="Your reply" value={reply} onChangeText={setReply} multiline className="min-h-[72px]" textAlignVertical="top" maxLength={600} />
                  <View className="flex-row gap-stack">
                    <Button disabled={savingReply} onPress={() => saveReply(r.id)}>{savingReply ? "Saving..." : "Save reply"}</Button>
                    <Button variant="ghost" disabled={savingReply} onPress={() => setReplying(undefined)}>Cancel</Button>
                  </View>
                </View>
              ) : (
                <View className="flex-row flex-wrap gap-stack">
                  {r.status !== "approved" ? <Button onPress={() => setStatus(r, "approved")}>Approve</Button> : null}
                  {r.status === "approved" ? <Button variant="tinted" onPress={() => setMeta(r.id, { featured: !meta[r.id]?.featured }, meta[r.id]?.featured ? "No longer featured" : "Review featured")}>{meta[r.id]?.featured ? "Unfeature" : "Feature"}</Button> : null}
                  <Button variant="tinted" onPress={() => { setReply(meta[r.id]?.reply ?? ""); setReplying(r.id); }}>{meta[r.id]?.reply ? "Edit reply" : "Reply"}</Button>
                  {r.status !== "rejected" ? <Button variant="ghost" onPress={() => setStatus(r, "rejected")}>Hide</Button> : null}
                </View>
              )}
            </Panel>
          ))
        ) : (
          <Nothing>{filter === "pending" ? "No reviews are waiting on you." : `No ${filter} reviews.`}</Nothing>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
