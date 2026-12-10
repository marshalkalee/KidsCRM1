import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowRight, CalendarPlus, CreditCard, ListTodo, MessageCircle, Paperclip, Pencil, RefreshCw, SearchX, Send, Sparkles, Trash2, UserRound, X, XCircle,
} from 'lucide-react'
import api from '../api/axios'
import LeadConversionModal from '../components/leads/LeadConversionModal'
import LeadModal from '../components/leads/LeadModal'
import { AIMessageModal, useAI } from '../components/ai/ai'
import { LeadGroups } from '../components/ai/assist'
import RejectModal from '../components/leads/RejectModal'
import LeadSaleModal from '../components/leads/LeadSaleModal'
import TrialBookingModal from '../components/leads/TrialBookingModal'
import TrialCancelModal from '../components/leads/TrialCancelModal'
import { STAGE_DOT, leadTitle, stageBadge } from '../components/leads/format'
import { getLeadsViewPreference } from '../components/leads/viewPreference'
import CallButton from '../components/telephony/CallButton'
import { useSession } from '../session/SessionContext'
import {
  Avatar, Badge, Button, Card, Dropdown, EmptyState, ErrorState, PageHeader, Skeleton, Textarea, ageLabel, apiErrorMessage, cn,
  formatDate, formatDateTime, money, useConfirm, useToast,
} from '../ui'
import WhatsAppButton from '../components/messaging/WhatsAppButton'
import WhatsAppThread from '../components/messaging/WhatsAppThread'
import { MediaPreview } from '../components/files/ProtectedFile'
import { ACCEPT_FILES, attachmentMedia } from '../components/files/fileHelpers'
import { t } from '../i18n'

/** Готовый текст первого сообщения в WhatsApp (ТЗ п. 4.5). */
function whatsappText(lead, organizationName) {
  const about = lead.direction_name ? t(' на {direction}', { direction: lead.direction_name }) : ''
  return t('Здравствуйте, {name}! Это {org}. Вы оставляли заявку{about} — удобно обсудить занятия?', {
    name: lead.parent_name, org: organizationName || 'KidsCRM', about,
  })
}

/**
 * Карточка заявки (TRU-96) — рабочее место менеджера перед звонком и
 * после. Слева: как связаться и что известно; справа: статус и переходы,
 * лента комментариев, история статусов. На телефоне — одна колонка.
 */
export default function LeadDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const confirm = useConfirm()
  const { user } = useSession()
  const [lead, setLead] = useState(null)
  const [state, setState] = useState('loading')
  const [history, setHistory] = useState([])
  // Этапы центра (TRU-154) — подписи и цвета кнопок «Решение по заявке».
  const [stages, setStages] = useState([])
  const [comments, setComments] = useState([])
  const [editing, setEditing] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [bookingTrial, setBookingTrial] = useState(null)
  const [cancellingTrial, setCancellingTrial] = useState(false)
  const [converting, setConverting] = useState(false)
  const [saleAfterConversion, setSaleAfterConversion] = useState(false)
  const [selling, setSelling] = useState(false)
  const [staff, setStaff] = useState([])
  const autoSaleHandled = useRef(false)
  const [writing, setWriting] = useState(false)
  const [creatingTask, setCreatingTask] = useState(false)
  const ai = useAI()

  const loadExtras = useCallback(() => {
    api.get(`leads/${id}/history/`).then(res => setHistory(res.data)).catch(() => {})
    api.get('leads/stages/').then(res => setStages(res.data)).catch(() => {})
    api.get(`leads/${id}/comments/`).then(res => setComments(res.data)).catch(() => {})
  }, [id])

  const load = useCallback(() => {
    api.get(`leads/${id}/`)
      .then(res => {
        setLead(res.data)
        setState('ready')
        if (location.state?.startSale && !autoSaleHandled.current) {
          autoSaleHandled.current = true
          if (res.data.converted_child || res.data.child) setSelling(true)
          else {
            setSaleAfterConversion(true)
            setConverting(true)
          }
        }
      })
      .catch(err => setState(err.response?.status === 404 ? 'missing' : 'error'))
    loadExtras()
  }, [id, loadExtras, location.state?.startSale])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    api.get('users/').then(res => setStaff((res.data.results || res.data).filter(u => ['owner', 'manager', 'admin'].includes(u.role) && u.is_active !== false))).catch(() => {})
  }, [])

  const storedReturnTo = location.state?.leadsReturnTo
  const leadsReturnTo = typeof storedReturnTo === 'string' && storedReturnTo.startsWith('/leads')
    ? storedReturnTo
    : `/leads?view=${getLeadsViewPreference()}`
  const back = { to: leadsReturnTo, label: t('Заявки') }
  if (state === 'loading') {
    return (
      <div>
        <PageHeader title={<Skeleton className="h-8 w-56" />} back={back} />
        <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
      </div>
    )
  }
  if (state === 'missing') {
    return <Card><EmptyState icon={SearchX} title={t('Заявка не найдена')} description={t('Возможно, её удалили или ссылка неверная.')} action={<Button to={leadsReturnTo}>{t('К заявкам')}</Button>} /></Card>
  }
  if (state === 'error') return <Card><ErrorState onRetry={load} /></Card>

  async function changeStatus(stageId, extra = {}) {
    try {
      const res = await api.post(`leads/${lead.id}/status/`, { stage: stageId, ...extra })
      setLead(res.data)
      if (res.data.status === 'trial_attended' && !res.data.converted_child) setConverting(true)
      loadExtras()
      toast.success(t('Статус: {status}', { status: t(res.data.stage_name) }))
    } catch (err) {
      toast.error(apiErrorMessage(err))
    }
  }

  async function reassign(userId) {
    try {
      const res = await api.patch(`leads/${lead.id}/`, { assigned_to: userId || null })
      setLead(res.data)
      toast.success(t('Ответственный изменён'))
    } catch (err) {
      toast.error(apiErrorMessage(err))
    }
  }

  async function remove() {
    const ok = await confirm({ title: t('Удалить заявку?'), message: t('Заявка «{name}» пропадёт из воронки.', { name: leadTitle(lead) }), confirmText: t('Удалить'), danger: true })
    if (!ok) return
    try {
      await api.delete(`leads/${lead.id}/`)
      toast.success(t('Заявка удалена'))
      navigate(leadsReturnTo, { replace: true })
    } catch (err) {
      toast.error(apiErrorMessage(err))
    }
  }

  function startSale() {
    if (lead.converted_child || lead.child) {
      setSelling(true)
      return
    }
    setSaleAfterConversion(true)
    setConverting(true)
  }

  async function createContactTask() {
    setCreatingTask(true)
    try {
      const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      const existing = await api.get('tasks/', {
        params: { lead: lead.id, type: 'contact', status: 'open' },
      })
      const rows = existing.data.results || existing.data
      if (rows.length > 0) {
        toast.success(t('По этой заявке уже есть открытая задача «Связаться»'))
        return
      }
      await api.post('tasks/', {
        type: 'contact',
        title: t('Связаться: {name}', { name: lead.parent_name }),
        lead: lead.id,
        branch: lead.branch || null,
        assigned_to: lead.assigned_to || user.id,
        due_at: dueAt,
      })
      toast.success(t('Задача создана со сроком на сутки'))
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setCreatingTask(false)
    }
  }

  const meta = stageBadge(lead)
  return (
    <div>
      <PageHeader
        back={back}
        title={leadTitle(lead)}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {lead.kind === 'renewal' && <Badge tone="info">{t('Продление')}</Badge>}
            <Badge tone={meta.tone} dot>{meta.label}</Badge>
            <span className={cn(lead.is_stale && 'font-semibold text-warning-600')}>
              {lead.days_in_status === 0 ? t('в статусе с сегодня') : t('в статусе {n} дн.', { n: lead.days_in_status })}
            </span>
            <span className="text-ink-subtle">{t('создана {date}', { date: formatDateTime(lead.created_at) })}</span>
          </span>
        }
        actions={
          <>
            <Button icon={Pencil} onClick={() => setEditing(true)}>{t('Редактировать')}</Button>
            <Button variant="danger-ghost" size="icon" onClick={remove} aria-label={t('Удалить заявку')}><Trash2 className="size-4" /></Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start">
        <aside className="space-y-4 lg:sticky lg:top-24">
          {/* На телефоне бронь — первой: место держится считанные часы. */}
          {lead.seat_hold && !lead.trial_booking && <div className="lg:hidden"><SeatHoldCard hold={lead.seat_hold} /></div>}
          <Card>
            <p className="text-[15px] font-bold text-ink">{t('Связаться')}</p>
            <p className="mt-1 text-sm text-ink-muted">{lead.parent_name} · <a href={`tel:${lead.phone}`} className="font-medium text-ink hover:text-brand-700">{lead.phone}</a></p>
            <div className={cn('mt-3 grid gap-2', user?.can_call && 'grid-cols-2')}>
              <CallButton phone={lead.phone} className="h-10 rounded-md bg-brand-600 text-sm font-semibold text-white shadow-card hover:bg-brand-700" />
              <WhatsAppButton phone={lead.phone} leadId={lead.id} text={whatsappText(lead, user?.organization_name)} onSent={load} className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-success-50 text-sm font-semibold text-success-600 hover:brightness-95">
                <MessageCircle className="size-4" /> WhatsApp
              </WhatsAppButton>
            </div>
            {ai.enabled && (
              <button
                type="button"
                onClick={() => setWriting(true)}
                className="mt-2 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-[#ddd6fe] bg-[#faf5ff] text-sm font-semibold text-[#7c3aed] hover:bg-[#f3e8ff]"
              >
                <Sparkles className="size-4" /> {t('Написать с ИИ')}
              </button>
            )}
          </Card>

          <Card>
            <p className="text-[15px] font-bold text-ink">{t('О заявке')}</p>
            <dl className="mt-2 divide-y divide-line text-sm">
              <Row label={t('Ребёнок')}>
                {lead.child
                  ? <Link to={`/children/${lead.child}`} className="text-brand-600 hover:underline">{lead.renewal_child_name}</Link>
                  : lead.child_name || '—'}
                {lead.child_age != null && <span className="text-ink-muted"> · {ageLabel(lead.child_age)}</span>}
              </Row>
              <Row label={t('Направление')}>{lead.direction_name || '—'}</Row>
              <Row label={t('Филиал')}>{lead.branch_name || '—'}</Row>
              {lead.kind !== 'renewal' && <Row label={t('Источник')}>{lead.source_name ? t(lead.source_name) : '—'}</Row>}
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-ink-subtle">{t('Ответственный')}</dt>
                <dd className="w-44">
                  <Dropdown
                    size="sm"
                    value={lead.assigned_to || ''}
                    onChange={reassign}
                    ariaLabel={t('Ответственный')}
                    options={[{ value: '', label: t('Не назначен') }, ...staff.map(u => ({ value: u.id, label: u.full_name }))]}
                  />
                </dd>
              </div>
            </dl>
          </Card>

          {!lead.converted_child && lead.kind !== 'renewal' && <LeadGroups leadId={lead.id} />}

          {lead.converted_child && (
            <Card>
              <p className="text-[15px] font-bold text-ink">{t('Стал клиентом')}</p>
              <Link to={`/children/${lead.converted_child}`} className="mt-2 flex items-center gap-3 rounded-md px-1 py-1.5 hover:bg-surface-muted">
                <Avatar name={lead.converted_child_name} />
                <span className="flex-1 font-semibold text-ink">{lead.converted_child_name}</span>
                <ArrowRight className="size-4 text-ink-subtle" />
              </Link>
            </Card>
          )}
        </aside>

        <div className="min-w-0 space-y-6">
          {lead.seat_hold && !lead.trial_booking && <div className="hidden lg:block"><SeatHoldCard hold={lead.seat_hold} /></div>}
          {lead.trial_booking && (
            <TrialBookingCard
              booking={lead.trial_booking}
              canModify={lead.status === 'trial_scheduled'}
              onReschedule={() => setBookingTrial('reschedule')}
              onCancel={() => setCancellingTrial(true)}
            />
          )}
          {lead.sold_subscription_details && (
            <Card className="border-success-600/20 bg-success-50/40">
              <div className="flex items-center gap-2">
                <CreditCard className="size-4 text-success-600" />
                <p className="text-[15px] font-bold text-ink">{t('Проданный абонемент')}</p>
              </div>
              <p className="mt-2 font-semibold text-ink">{lead.sold_subscription_details.name}</p>
              <p className="mt-1 text-sm text-ink-muted">
                {formatDate(lead.sold_subscription_details.starts_on)}–{formatDate(lead.sold_subscription_details.ends_on)} · {money(lead.sold_subscription_details.price)}
              </p>
              <Button
                className="mt-3 w-full"
                size="sm"
                to={`/children/${lead.converted_child || lead.child}?tab=subscriptions`}
                icon={ArrowRight}
              >
                {t('Открыть абонементы ребёнка')}
              </Button>
            </Card>
          )}
          <StatusCard
            lead={lead}
            onBookTrial={() => setBookingTrial('book')}
            onStartSale={startSale}
            stages={stages}
            onChange={stage => (stage.role === 'rejected' ? setRejecting(stage.id) : changeStatus(stage.id))}
            onCreateTask={createContactTask}
            creatingTask={creatingTask}
          />
          <WhatsAppThread leadId={lead.id} />
          <CommentsCard leadId={lead.id} comments={comments} onAdded={comment => setComments(list => [...list, comment])} />
          <HistoryCard history={history} />
        </div>
      </div>

      {writing && <AIMessageModal lead={lead} onClose={() => setWriting(false)} />}
      {editing && <LeadModal lead={lead} onClose={() => setEditing(false)} onSaved={saved => { setLead(saved); setEditing(false) }} />}
      {bookingTrial && (
        <TrialBookingModal
          lead={lead}
          mode={bookingTrial}
          onClose={() => setBookingTrial(null)}
          onEdit={() => {
            setBookingTrial(null)
            setEditing(true)
          }}
          onBooked={saved => {
            setLead(saved)
            setBookingTrial(null)
            loadExtras()
          }}
        />
      )}
      {cancellingTrial && (
        <TrialCancelModal
          lead={lead}
          onClose={() => setCancellingTrial(false)}
          onCancelled={saved => {
            setLead(saved)
            setCancellingTrial(false)
            loadExtras()
          }}
        />
      )}
      {converting && (
        <LeadConversionModal
          lead={lead}
          forSale={saleAfterConversion}
          onClose={() => {
            setConverting(false)
            setSaleAfterConversion(false)
          }}
          onConverted={saved => {
            setLead(saved)
            setConverting(false)
            if (saleAfterConversion) {
              setSaleAfterConversion(false)
              setSelling(true)
            }
            loadExtras()
          }}
        />
      )}
      {selling && (
        <LeadSaleModal
          lead={lead}
          onClose={() => setSelling(false)}
          onSold={saved => {
            setLead(saved)
            setSelling(false)
            loadExtras()
          }}
        />
      )}
      {rejecting && (
        <RejectModal
          lead={lead}
          onCancel={() => setRejecting(false)}
          onConfirm={async extra => { const stageId = rejecting; setRejecting(false); await changeStatus(stageId, extra) }}
        />
      )}
    </div>
  )
}

/** Бронь места из каталога (TRU-180): держится до срока, подтверждается записью на пробное. */
function SeatHoldCard({ hold }) {
  return (
    <Card className={hold.active ? 'border-warning-600/20 bg-warning-50/50' : ''}>
      <div className="flex flex-wrap items-center gap-2">
        <CalendarPlus className="size-4 text-warning-600" />
        <p className="text-[15px] font-bold text-ink">{t('Бронь места из каталога')}</p>
        <Badge tone={hold.active ? 'warning' : 'neutral'}>{hold.active ? t('Место держится') : t('Бронь истекла')}</Badge>
      </div>
      <p className="mt-2 font-semibold text-ink">{hold.group_name} · {formatDateTime(hold.starts_at_local)}</p>
      <p className="text-[13px] text-ink-muted">{hold.branch_name}</p>
      <p className="mt-2 text-[13px] text-ink-muted">
        {hold.active
          ? t('Родитель выбрал это занятие в каталоге. Место держится до {when} — позвоните и запишите на пробное, иначе бронь снимется сама.', { when: formatDateTime(hold.expires_at_local) })
          : t('Бронь не подтвердили до {when}, место освободилось. Можно записать на это или другое занятие.', { when: formatDateTime(hold.expires_at_local) })}
      </p>
    </Card>
  )
}

function Row({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-ink-subtle">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium text-ink">{children}</dd>
    </div>
  )
}

function TrialBookingCard({ booking, canModify, onReschedule, onCancel }) {
  return (
    <Card className="border-brand-200 bg-[linear-gradient(135deg,#fff7f5,#ffffff)]">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarPlus className="size-5 text-brand-600" />
            <p className="font-bold text-ink">{t('Пробное занятие назначено')}</p>
            <Badge tone="warning">{t('Пробное')}</Badge>
          </div>
          <p className="mt-2 text-[15px] font-semibold text-ink">{booking.group_name}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {formatDateTime(booking.starts_at_local)}–{booking.ends_at_local.slice(11, 16)} · {booking.branch_name}
            {booking.room_name ? ` · ${booking.room_name}` : ''}
          </p>
          {booking.teacher_name && <p className="mt-1 text-xs text-ink-subtle">{booking.teacher_name}</p>}
        </div>
        <div className="grid w-full gap-2 sm:w-auto sm:min-w-56">
          <Button
            to={`/schedule?date=${booking.starts_at_local.slice(0, 10)}&view=day&lesson=${booking.lesson_id}`}
            icon={CalendarPlus}
          >
            {t('Открыть в календаре')}
          </Button>
          {canModify && (
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" icon={RefreshCw} onClick={onReschedule}>{t('Перенести')}</Button>
              <Button size="sm" variant="danger-ghost" icon={XCircle} onClick={onCancel}>{t('Отменить')}</Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

function StatusCard({ lead, stages, onChange, onBookTrial, onStartSale, onCreateTask, creatingTask }) {
  // Запись на пробное — отдельной кнопкой с выбором занятия, не этапом.
  const targets = stages.filter(
    s => !(s.is_system && s.role === 'trial_scheduled') && lead.allowed_stages.includes(s.id),
  )
  const canSell = !lead.sold_subscription && (
    lead.allowed_transitions.includes('purchased') || lead.status === 'purchased'
  )
  const canBookTrial = lead.kind !== 'renewal'
    && !lead.trial_booking
    && lead.allowed_transitions.includes('trial_scheduled')
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] font-bold text-ink">{t('Решение по заявке')}</p>
        {lead.status === 'rejected' && lead.rejection_reason_name && (
          <span className="text-[13px] text-ink-muted">{t('Причина отказа')}: <span className="font-semibold text-danger-600">{t(lead.rejection_reason_name)}</span>{lead.rejection_comment && ` — ${lead.rejection_comment}`}</span>
        )}
      </div>
      {targets.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {targets.map(s => (
            <Button key={s.id} size="sm" variant={s.role === 'rejected' ? 'danger-ghost' : 'secondary'} onClick={() => onChange(s)}>
              <span className={cn('size-2 rounded-full', STAGE_DOT[s.color])} />
              {t(s.name)}
            </Button>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm text-ink-muted">{t('Заявка закрыта покупкой — дальше это клиент.')}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        {canSell && (
          <Button size="sm" variant="primary" icon={CreditCard} onClick={onStartSale}>
            {t('Оформить абонемент')}
          </Button>
        )}
        {lead.kind !== 'renewal' && (
          <Button
            size="sm"
            variant="ghost"
            icon={CalendarPlus}
            disabled={!canBookTrial}
            onClick={onBookTrial}
          >
            {lead.trial_booking ? t('Пробное назначено') : t('Записать на пробное')}
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={ListTodo} loading={creatingTask} onClick={onCreateTask}>{t('Создать задачу')}</Button>
      </div>
    </Card>
  )
}

/** Заметки заявки: о чём договорились, плюс файлы. Переписка WhatsApp — в чате выше. */
function CommentsCard({ leadId, comments, onAdded }) {
  const toast = useToast()
  const [text, setText] = useState('')
  const [files, setFiles] = useState([])
  const [saving, setSaving] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (!text.trim()) return
    setSaving(true)
    try {
      const body = new FormData()
      body.append('text', text)
      files.forEach(file => body.append('files', file))
      const res = await api.post(`leads/${leadId}/comments/`, body)
      onAdded(res.data)
      setText('')
      setFiles([])
    } catch (err) {
      toast.error(err.response?.data?.files?.[0] || apiErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <p className="text-[15px] font-bold text-ink">{t('Заметки')}</p>
      {comments.length === 0 ? (
        <p className="mt-2 text-sm text-ink-muted">{t('Пока пусто. Запишите, о чём договорились после звонка.')}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {comments.map(comment => (
            <li key={comment.id} className="flex gap-3">
              <Avatar name={comment.author_name || '?'} className="!size-7 !text-[10px]" />
              <div className="min-w-0 flex-1 rounded-lg bg-surface-muted px-3 py-2">
                <p className="text-xs text-ink-subtle"><span className="font-semibold text-ink-muted">{comment.author_name}</span> · {formatDateTime(comment.created_at)}</p>
                <p className="mt-0.5 whitespace-pre-line text-sm text-ink">{comment.text}</p>
                {comment.attachments?.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {comment.attachments.map(file => (
                      <MediaPreview key={file.id} media={attachmentMedia(`leads/${leadId}/comments/${comment.id}/files/${file.id}/`, file)} />
                    ))}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="mt-3 space-y-2">
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((file, index) => (
              <span key={`${file.name}-${index}`} className="inline-flex max-w-full items-center gap-1 rounded-md bg-surface-muted px-2 py-1 text-xs text-ink">
                <Paperclip className="size-3.5 shrink-0" />
                <span className="truncate">{file.name}</span>
                <button type="button" aria-label={t('Убрать файл')} onClick={() => setFiles(list => list.filter((_, i) => i !== index))} className="text-ink-subtle hover:text-ink">
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          {files.length < 5 && (
            <label className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink" title={t('Прикрепить файл')} aria-label={t('Прикрепить файл')}>
              <Paperclip className="size-[18px]" />
              <input
                type="file"
                multiple
                accept={ACCEPT_FILES}
                className="sr-only"
                onChange={event => {
                  const picked = Array.from(event.target.files || [])
                  setFiles(list => [...list, ...picked].slice(0, 5))
                  event.target.value = ''
                }}
              />
            </label>
          )}
          <Textarea rows={2} value={text} onChange={e => setText(e.target.value)} placeholder={t('Новая заметка')} aria-label={t('Новая заметка')} className="flex-1" maxLength={2000} />
          <Button type="submit" variant="primary" size="icon" loading={saving} disabled={!text.trim()} aria-label={t('Добавить заметку')}><Send className="size-4" /></Button>
        </div>
      </form>
    </Card>
  )
}

function HistoryCard({ history }) {
  return (
    <Card>
      <p className="text-[15px] font-bold text-ink">{t('История статусов')}</p>
      <ol className="mt-3 space-y-0">
        {[...history].reverse().map((change, index) => {
          return (
            <li key={change.id} className="relative flex gap-3 pb-4 last:pb-0">
              {index < history.length - 1 && <span className="absolute left-[5px] top-4 h-full w-px bg-line" />}
              <span className={cn('relative mt-1.5 size-[11px] shrink-0 rounded-full ring-4 ring-surface', STAGE_DOT[change.to_stage_color])} />
              <div className="min-w-0 text-sm">
                <p className="text-ink">
                  {change.event_type === 'trial_rescheduled' ? (
                    <span className="font-semibold">{t('Пробное занятие перенесено')}</span>
                  ) : change.from_status ? (
                    <><span className="text-ink-muted">{t(change.from_status_label)}</span> → <span className="font-semibold">{t(change.to_status_label)}</span></>
                  ) : (
                    <span className="font-semibold">{t('Заявка создана')}</span>
                  )}
                </p>
                <p className="text-xs text-ink-subtle">
                  {formatDateTime(change.changed_at)}
                  {change.is_automatic
                    ? ` · ${t('Автоматически')}`
                    : change.changed_by_name
                      ? ` · ${change.changed_by_name}`
                      : ` · ${t('система')}`}
                </p>
                {change.rejection_reason_name && <p className="mt-0.5 text-xs text-danger-600">{t('Причина')}: {t(change.rejection_reason_name)}{change.comment && ` — ${change.comment}`}</p>}
                {!change.rejection_reason_name && change.comment && <p className="mt-0.5 text-xs text-ink-muted">{change.comment}</p>}
              </div>
            </li>
          )
        })}
      </ol>
      {history.length === 0 && <p className="mt-2 flex items-center gap-2 text-sm text-ink-muted"><UserRound className="size-4" />{t('Истории пока нет')}</p>}
    </Card>
  )
}
