"use client";

import { useState, useEffect } from "react";
import { Loader2, Plus, Trash2, Pencil, Save, X, Brain } from "lucide-react";
import { Button, Card, EmptyState, Select, Textarea } from "@/components/ui";

const CATEGORY_LABELS: Record<string, string> = {
  campaign_performance: "Campaign Performance",
  audience_insight: "Audience Insight",
  content_preference: "Content Preference",
  timing: "Timing",
  general: "General",
};

async function memoryRequest(init?: RequestInit) {
  const response = await fetch("/api/business-memory", init);
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Business memory is unavailable.");
  return result;
}

export default function BusinessMemoryView() {
  const [memories, setMemories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [newInsight, setNewInsight] = useState("");
  const [newCategory, setNewCategory] = useState("general");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editingVersion, setEditingVersion] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    memoryRequest().then((d) => setMemories(d.memories ?? []))
      .catch((error) => setError(error.message)).finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function addMemory() {
    if (!newInsight.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await memoryRequest({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ insight: newInsight, category: newCategory }) });
      setNewInsight(""); setShowForm(false);
      setNotice("Memory saved.");
      load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The memory couldn’t be saved.");
    }
  }

  async function saveEdit(id: string) {
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await memoryRequest({ method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, insight: editText, expectedUpdatedAt: editingVersion }) });
      setEditingId(null);
      setNotice("Correction saved.");
      load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The correction couldn’t be saved.");
      load();
    } finally {
      setSavingEdit(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    setNotice(null);
    try {
      await memoryRequest({ method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The memory couldn’t be removed.");
    }
  }

  const byCategory: Record<string, any[]> = memories.reduce((acc: Record<string, any[]>, m: any) => {
    (acc[m.category] ??= []).push(m);
    return acc;
  }, {} as Record<string, any[]>);

  return (
    <div className="space-y-5">
      <div className="card p-4 flex items-start gap-3">
        <Brain className="w-5 h-5 text-brand-400 shrink-0 mt-0.5" />
        <p className="text-xs text-slate-500">
          Hawlai uses these notes about your business when they’re relevant. Save instructions, preferences, commitments, and decisions here. Edit a note when it changes.
        </p>
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      {notice && <p className="text-sm text-green-400" role="status">{notice}</p>}

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-slate-700">Add something to remember</p>
          <Button size="sm" onClick={() => setShowForm(!showForm)}><Plus className="w-3.5 h-3.5" /> Add</Button>
        </div>
        {showForm && (
          <div className="space-y-2 bg-slate-200 rounded-lg p-3">
            <Textarea
              value={newInsight}
              onChange={(e) => setNewInsight(e.target.value)}
              placeholder="e.g. Our Diwali campaign got 3x the leads of a regular promo"
              rows={2}
            />
            <Select value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="w-auto">
              {Object.entries(CATEGORY_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
            <Button onClick={addMemory}>Save</Button>
          </div>
        )}
      </Card>

      {loading ? (
        <p className="text-xs text-slate-400 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading...</p>
      ) : memories.length === 0 ? (
        <Card padding="none">
          <EmptyState title="Nothing remembered yet" description="This fills up as Master Chat notices real patterns, or you add one above." />
        </Card>
      ) : (
        Object.entries(byCategory).map(([category, items]: [string, any[]]) => (
          <Card key={category} className="space-y-2">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{CATEGORY_LABELS[category] ?? category}</p>
            {items.map((m) => (
              <div key={m.id} className="bg-slate-200 rounded-lg p-3">
                {editingId === m.id ? (
                  <div className="space-y-2">
                    <Textarea aria-label="Correct memory" value={editText} onChange={(e) => setEditText(e.target.value)} rows={2} maxLength={1000} />
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={() => saveEdit(m.id)} loading={savingEdit}>{!savingEdit && <Save className="w-3 h-3" />} Save</Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}><X className="w-3 h-3" /> Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm text-slate-700 flex-1">{m.insight}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button aria-label="Edit memory" onClick={() => { setEditingId(m.id); setEditText(m.insight); setEditingVersion(m.updated_at ?? null); }} className="text-slate-400 hover:text-brand-500"><Pencil className="w-3.5 h-3.5" /></button>
                      <button aria-label="Remove memory" onClick={() => remove(m.id)} className="text-slate-400 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </Card>
        ))
      )}
    </div>
  );
}
