'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, FileText, Pencil } from 'lucide-react';
import type { Locale } from '@/lib/locales.mjs';

const labels: Record<Locale, [string, string, string, string, string, string]> = {
  en: ['Copy page for an AI', 'View as Markdown', 'Edit this page', 'Copying', 'Copied', 'Copy failed'],
  ar: ['نسخ الصفحة للذكاء الاصطناعي', 'عرض بصيغة Markdown', 'تعديل هذه الصفحة', 'جار النسخ', 'تم النسخ', 'تعذر النسخ'],
  de: ['Seite für KI kopieren', 'Als Markdown anzeigen', 'Diese Seite bearbeiten', 'Wird kopiert', 'Kopiert', 'Kopieren fehlgeschlagen'],
  es: ['Copiar página para IA', 'Ver como Markdown', 'Editar esta página', 'Copiando', 'Copiado', 'Error al copiar'],
  fr: ['Copier la page pour une IA', 'Voir en Markdown', 'Modifier cette page', 'Copie en cours', 'Copié', 'Échec de la copie'],
  hi: ['AI के लिए पेज कॉपी करें', 'Markdown में देखें', 'यह पेज संपादित करें', 'कॉपी हो रहा है', 'कॉपी किया गया', 'कॉपी विफल'],
  ja: ['AI用にページをコピー', 'Markdownで表示', 'このページを編集', 'コピー中', 'コピーしました', 'コピーに失敗しました'],
  'pt-br': ['Copiar página para IA', 'Ver como Markdown', 'Editar esta página', 'Copiando', 'Copiado', 'Falha ao copiar'],
  zh: ['复制页面供 AI 使用', '以 Markdown 查看', '编辑此页面', '正在复制', '已复制', '复制失败'],
  'zh-tw': ['複製頁面供 AI 使用', '以 Markdown 檢視', '編輯此頁面', '正在複製', '已複製', '複製失敗'],
  uk: ['Копіювати сторінку для ШІ', 'Переглянути як Markdown', 'Редагувати цю сторінку', 'Копіювання', 'Скопійовано', 'Не вдалося скопіювати'],
  vi: ['Sao chép trang cho AI', 'Xem dạng Markdown', 'Chỉnh sửa trang này', 'Đang sao chép', 'Đã sao chép', 'Sao chép thất bại'],
  tr: ['Sayfayı yapay zeka için kopyala', 'Markdown olarak görüntüle', 'Bu sayfayı düzenle', 'Kopyalanıyor', 'Kopyalandı', 'Kopyalanamadı'],
  pl: ['Kopiuj stronę dla AI', 'Wyświetl jako Markdown', 'Edytuj tę stronę', 'Kopiowanie', 'Skopiowano', 'Nie udało się skopiować'],
  ru: ['Копировать страницу для ИИ', 'Открыть как Markdown', 'Редактировать страницу', 'Копирование', 'Скопировано', 'Не удалось скопировать'],
  it: ['Copia pagina per IA', 'Visualizza come Markdown', 'Modifica questa pagina', 'Copia in corso', 'Copiato', 'Copia non riuscita'],
  ko: ['AI용 페이지 복사', 'Markdown으로 보기', '이 페이지 편집', '복사 중', '복사됨', '복사 실패'],
};

export function PageTools({ locale, markdownUrl, editUrl }: { locale: Locale; markdownUrl: string; editUrl: string }) {
  const [state, setState] = useState<'idle' | 'pending' | 'success' | 'error'>('idle');
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const [copy, view, edit, pending, success, error] = labels[locale];
  const messages = { idle: copy, pending, success, error };
  const feedback = state === 'idle' ? '' : messages[state];
  async function copyPage() {
    if (state === 'pending') return;
    setState('pending');
    try {
      const clipboard = navigator.clipboard;
      if (!clipboard) throw new Error('Clipboard unavailable');
      const text = fetch(markdownUrl).then(async (response) => {
        if (!response.ok) throw new Error('Markdown unavailable');
        return response.text();
      });
      if (typeof ClipboardItem !== 'undefined' && clipboard.write) {
        await clipboard.write([new ClipboardItem({ 'text/plain': text.then((value) => new Blob([value], { type: 'text/plain' })) })]);
      } else {
        await clipboard.writeText(await text);
      }
      setState('success');
    } catch { setState('error'); }
  }
  const CopyIcon = state === 'success' ? Check : Copy;
  return <div className="docs-page-tools">
    <button type="button" className="docs-tool" disabled={!mounted} aria-disabled={state === 'pending'}
      aria-label={feedback ? `${copy}: ${feedback}` : copy} data-copy-state={state} onClick={copyPage}>
      <CopyIcon aria-hidden="true" />
      <span className="docs-tool-label" aria-hidden="true">
        {Object.entries(messages).map(([key, label]) => <span key={key} data-current={key === state}>{label}</span>)}
      </span>
    </button>
    <span className="sr-only" role="status">{feedback}</span>
    <a className="docs-tool" href={markdownUrl}><FileText aria-hidden="true" /><span>{view}</span></a>
    <a className="docs-tool" href={editUrl}><Pencil aria-hidden="true" /><span>{edit}</span></a>
  </div>;
}
