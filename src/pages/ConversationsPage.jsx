import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Lock,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Pencil,
  Phone,
  PhoneOff,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Users,
  Video,
  X
} from 'lucide-react'
import {
  useApp
} from '../context/AppContext.jsx'
import {
  activeUsersForInstitution,
  conversationMembers,
  conversationsFor,
  createConversation,
  deleteConversationForUser,
  deleteMessageForUser,
  editMessage,
  markConversationRead,
  messagesFor,
  sendMessage,
  unreadCount
} from '../lib/db.js'
import {
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  Modal,
  PageHeader,
  Select
} from '../components/ui.jsx'

export default function ConversationsPage() {
  const { db, user, institutionId, t, mutate, toast, canDo, refresh, supabaseClient } = useApp()
  const [selectedId, setSelectedId] = useState(null)
  const [open, setOpen] = useState(false)
  const [type, setType] = useState('direct')
  const [title, setTitle] = useState('')
  const [participants, setParticipants] = useState([])
  const [memberSearch, setMemberSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [editDraft, setEditDraft] = useState('')
  const [formError, setFormError] = useState('')
  const [pendingAttachment, setPendingAttachment] = useState(null)
  const [recording, setRecording] = useState(false)
  const [callStatus, setCallStatus] = useState('idle')
  const [callKind, setCallKind] = useState(null)
  const [incomingCall, setIncomingCall] = useState(null)
  const [localStream, setLocalStream] = useState(null)
  const [remoteStream, setRemoteStream] = useState(null)
  const bottomRef = useRef(null)
  const recorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const chunksRef = useRef([])
  const peerRef = useRef(null)
  const callChannelRef = useRef(null)
  const iceQueueRef = useRef([])
  const localVideoRef = useRef(null)
  const remoteVideoRef = useRef(null)

  const conversations = useMemo(() => conversationsFor(db, user), [db, user])
  const selected = conversations.find(c => c.id === selectedId) || conversations[0] || null
  const messages = selected ? messagesFor(db, user, selected.id) : []
  const colleagues = useMemo(
    () => activeUsersForInstitution(db, institutionId).filter(member => member.id !== user.id),
    [db, institutionId, user.id]
  )
  const filteredColleagues = useMemo(() => {
    const needle = String(memberSearch || '').trim().toLowerCase()
    if (!needle) return colleagues
    return colleagues.filter(member => [
      member.name,
      member.email,
      member.role ? t(`role.${member.role}`) : ''
    ].some(value => String(value || '').toLowerCase().includes(needle)))
  }, [colleagues, memberSearch, t])
  const members = selected ? conversationMembers(db, selected) : []
  const roleLabel = role => t(`role.${role}`) || role
  const isDirect = Boolean(selected && selected.type === 'direct')

  const readAsDataUrl = file => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })

  const attachmentFromFile = async file => {
    if (!file) return null
    if (file.size > 25 * 1024 * 1024) {
      toast(t('conversations.attachmentTooLarge'), 'error')
      return null
    }
    const kind = file.type.startsWith('image/') ? 'image'
      : file.type.startsWith('video/') ? 'video'
        : file.type.startsWith('audio/') ? 'audio'
          : null
    if (!kind) {
      toast(t('conversations.invalidAttachment'), 'error')
      return null
    }
    return {
      kind,
      mimeType: file.type,
      fileName: file.name,
      size: file.size,
      dataUrl: await readAsDataUrl(file)
    }
  }

  const sendSignal = payload => {
    const channel = callChannelRef.current
    if (!channel) return Promise.resolve()
    return channel.send({ type: 'broadcast', event: 'call-signal', payload: { ...payload, from: user.id } }).catch(() => {})
  }

  const cleanupCall = (notify = true) => {
    if (notify) void sendSignal({ type: 'hangup' })
    try { peerRef.current?.close() } catch { /* already closed */ }
    peerRef.current = null
    iceQueueRef.current = []
    mediaStreamRef.current?.getTracks?.().forEach(track => track.stop())
    mediaStreamRef.current = null
    setLocalStream(null)
    setRemoteStream(null)
    setIncomingCall(null)
    setCallStatus('idle')
    setCallKind(null)
  }

  const createPeer = () => {
    if (peerRef.current) return peerRef.current
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    pc.ontrack = event => setRemoteStream(event.streams?.[0] || null)
    pc.onicecandidate = event => {
      if (event.candidate) void sendSignal({ type: 'ice', candidate: event.candidate })
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setCallStatus('connected')
    }
    peerRef.current = pc
    return pc
  }

  const startCall = async kind => {
    if (!selected || selected.type !== 'direct') {
      toast(t('conversations.callGroupUnsupported'), 'error')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' })
      mediaStreamRef.current = stream
      setLocalStream(stream)
      const pc = createPeer()
      stream.getTracks().forEach(track => pc.addTrack(track, stream))
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      setCallKind(kind)
      setCallStatus('calling')
      await sendSignal({ type: 'offer', kind, sdp: offer })
    } catch (error) {
      console.error('Call failed:', error)
      toast(t('errors.generic'), 'error')
      cleanupCall(false)
    }
  }

  const acceptCall = async () => {
    if (!incomingCall) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: incomingCall.kind === 'video' })
      mediaStreamRef.current = stream
      setLocalStream(stream)
      const pc = createPeer()
      stream.getTracks().forEach(track => pc.addTrack(track, stream))
      await pc.setRemoteDescription(incomingCall.offer)
      for (const candidate of iceQueueRef.current.splice(0)) {
        await pc.addIceCandidate(candidate).catch(() => {})
      }
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      setCallKind(incomingCall.kind)
      setCallStatus('calling')
      await sendSignal({ type: 'answer', sdp: answer })
      setIncomingCall(null)
    } catch (error) {
      console.error('Accept call failed:', error)
      toast(t('errors.generic'), 'error')
      cleanupCall(false)
    }
  }

  const declineCall = () => {
    void sendSignal({ type: 'hangup' })
    cleanupCall(false)
  }

  const toggleRecording = async () => {
    if (recording) {
      recorderRef.current?.stop()
      return
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast(t('conversations.invalidAttachment'), 'error')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
        .find(candidate => MediaRecorder.isTypeSupported(candidate)) || ''
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorderRef.current = recorder
      chunksRef.current = []
      recorder.ondataavailable = event => {
        if (event.data?.size) chunksRef.current.push(event.data)
      }
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop())
        if (mediaStreamRef.current === stream) mediaStreamRef.current = null
        setRecording(false)
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        const file = new File([blob], `voice-${Date.now()}.webm`, { type: blob.type || 'audio/webm' })
        const ready = await attachmentFromFile(file)
        if (ready) setPendingAttachment(ready)
      }
      recorder.start()
      setRecording(true)
    } catch (error) {
      console.error('Voice recording failed:', error)
      toast(t('errors.generic'), 'error')
      setRecording(false)
    }
  }

  useEffect(() => {
    if (localVideoRef.current && localStream) localVideoRef.current.srcObject = localStream
  }, [localStream, callStatus])
  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) remoteVideoRef.current.srcObject = remoteStream
  }, [remoteStream, callStatus])

  // 1:1 call signalling over Supabase Realtime broadcast. A TURN server is
  // still required for symmetric-NAT peers; STUN alone is best-effort.
  useEffect(() => {
    if (!supabaseClient || !selected || selected.type !== 'direct') return undefined
    cleanupCall(false)
    const channel = supabaseClient.channel(`conversation-call-${selected.id}`)
    callChannelRef.current = channel
    const onSignal = async ({ payload }) => {
      if (!payload || payload.from === user.id) return
      try {
        if (payload.type === 'offer') {
          if (peerRef.current) return
          setIncomingCall({ offer: payload.sdp, kind: payload.kind || 'audio', from: payload.from })
          setCallKind(payload.kind || 'audio')
          setCallStatus('incoming')
        } else if (payload.type === 'answer') {
          const pc = peerRef.current
          if (!pc) return
          await pc.setRemoteDescription(payload.sdp)
          for (const candidate of iceQueueRef.current.splice(0)) {
            await pc.addIceCandidate(candidate).catch(() => {})
          }
          setCallStatus('connected')
        } else if (payload.type === 'ice') {
          const pc = peerRef.current
          if (pc?.remoteDescription) await pc.addIceCandidate(payload.candidate).catch(() => {})
          else iceQueueRef.current.push(payload.candidate)
        } else if (payload.type === 'hangup') {
          cleanupCall(false)
        }
      } catch (error) {
        console.error('Call signal failed:', error)
      }
    }
    channel.on('broadcast', { event: 'call-signal' }, onSignal).subscribe()
    return () => {
      cleanupCall(false)
      supabaseClient.removeChannel(channel)
      if (callChannelRef.current === channel) callChannelRef.current = null
    }
  }, [supabaseClient, selected?.id, selected?.type, user.id])

  useEffect(() => {
    if (!canDo('conversations.write') || !selected) return
    if (messages.some(message => !(message.readBy || []).includes(user.id))) {
      mutate(draftDB => markConversationRead(draftDB, user, selected.id))
    }
  }, [selected?.id, messages.length, canDo]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (bottomRef.current) bottomRef.current.scrollTop = bottomRef.current.scrollHeight
  }, [messages.length, selected?.id])

  // Realtime is a refresh trigger, not a second source of truth: every event
  // reloads the authoritative snapshot so RLS continues to decide visibility.
  // Events are debounced to avoid a full reload per row when several land at once.
  useEffect(() => {
    if (!supabaseClient || !institutionId || typeof refresh !== 'function') return undefined
    let timer = null
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        refresh().catch(error => console.error('Conversation realtime refresh failed:', error))
      }, 400)
    }
    const channel = supabaseClient
      .channel(`conversations-${institutionId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'messages', filter: `institution_id=eq.${institutionId}`
      }, schedule)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'conversations', filter: `institution_id=eq.${institutionId}`
      }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reads' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_hides', filter: `institution_id=eq.${institutionId}` }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_hides', filter: `institution_id=eq.${institutionId}` }, schedule)
      .subscribe()
    return () => {
      if (timer) clearTimeout(timer)
      supabaseClient.removeChannel(channel)
    }
  }, [supabaseClient, institutionId, refresh])

  const resetForm = () => {
    setType('direct')
    setTitle('')
    setParticipants([])
    setMemberSearch('')
    setFormError('')
  }

  const openCreate = () => {
    resetForm()
    setOpen(true)
  }

  const changeType = nextType => {
    setType(nextType)
    setParticipants(current => nextType === 'direct' ? current.slice(0, 1) : current)
    if (nextType === 'direct') setTitle('')
    setFormError('')
  }

  const toggleParticipant = id => {
    setParticipants(current => {
      if (type === 'direct') return current.includes(id) ? [] : [id]
      return current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    })
  }

  const send = async event => {
    event.preventDefault()
    if (!selected || (!draft.trim() && !pendingAttachment)) return
    const result = await mutate((draftDB, actor) => sendMessage(draftDB, actor, selected.id, draft, pendingAttachment))
    if (result.ok) {
      setDraft('')
      setPendingAttachment(null)
    } else if (result.error === 'attachment') {
      toast(t('conversations.invalidAttachment'), 'error')
    } else {
      toast(t(result.error === 'required' ? 'conversations.messageRequired' : 'errors.forbidden'), 'error')
    }
  }

  const create = async event => {
    event.preventDefault()
    setFormError('')
    if (participants.length === 0 || (type === 'group' && participants.length < 2)) {
      setFormError(t('conversations.needParticipants'))
      return
    }
    if (type === 'group' && !title.trim()) {
      setFormError(t('errors.requiredFields'))
      return
    }
    const result = await mutate((draftDB, actor) => createConversation(draftDB, actor, {
      title,
      type,
      participantIds: participants
    }))
    if (result.ok) {
      setOpen(false)
      resetForm()
      setSelectedId(result.conversation.id)
      toast(t('conversations.created'))
    } else if (result.error === 'participants') {
      setFormError(t('conversations.needParticipants'))
    } else if (result.error === 'required') {
      setFormError(t('errors.requiredFields'))
    } else {
      setFormError(t('errors.forbidden'))
    }
  }

  const startEdit = message => {
    setEditingId(message.id)
    setEditDraft(message.body)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditDraft('')
  }

  const saveEdit = async message => {
    if (!editDraft.trim()) {
      toast(t('conversations.messageRequired'), 'error')
      return
    }
    const result = await mutate((draftDB, actor) => editMessage(draftDB, actor, message.id, editDraft))
    if (result.ok) {
      cancelEdit()
      toast(t('common.saved'))
    } else {
      toast(t(result.error === 'forbidden' ? 'conversations.onlySenderCanEdit' : 'errors.generic'), 'error')
    }
  }

  const removeMessage = async message => {
    if (!window.confirm(t('conversations.deleteMessageConfirm'))) return
    const result = await mutate(draftDB => deleteMessageForUser(draftDB, user, message.id))
    if (result.ok) toast(t('conversations.hiddenForMe'))
    else toast(t('errors.forbidden'), 'error')
  }

  const removeConversation = async () => {
    if (!selected || !window.confirm(t('conversations.deleteConversationConfirm'))) return
    const target = selected.id
    const result = await mutate(draftDB => deleteConversationForUser(draftDB, user, target))
    if (result.ok) {
      setSelectedId(null)
      toast(t('conversations.hiddenForMe'))
    } else {
      toast(t('errors.forbidden'), 'error')
    }
  }

  const isReadByOthers = message => {
    const others = (selected?.participantIds || []).filter(id => id !== message.senderId)
    return others.length > 0 && others.every(id => (message.readBy || []).includes(id))
  }

  return (
    <div className="page">
      <PageHeader
        title={t('conversations.title')}
        subtitle={t('conversations.subtitle')}
        actions={canDo('conversations.write') ? <Button icon={MessageSquarePlus} onClick={openCreate}>{t('conversations.newConversation')}</Button> : null}
      />

      <p className="muted small"><ShieldCheck size={14} /> {t('conversations.institutionIsolated')}</p>

      <div className="conversation-layout">
        <Card title={t('conversations.title')} padded={false}>
          {conversations.length === 0 ? <Empty text={t('conversations.noConversations')} icon={Users} /> : (
            <ul className="conversation-list">
              {conversations.map(conversation => {
                const unread = unreadCount(db, user, conversation.id)
                return (
                  <li key={conversation.id}>
                    <button
                      className={`conversation-item ${selected?.id === conversation.id ? 'active' : ''}`}
                      onClick={() => setSelectedId(conversation.id)}
                    >
                      <div>
                        <strong>{conversation.title}</strong>
                        <small>
                          {conversation.type === 'group' ? t('conversations.group') : t('conversations.direct')}
                          {' · '}
                          {conversation.participantIds.length} {t('conversations.members')}
                        </small>
                      </div>
                      {unread > 0 ? <Badge tone="danger">{unread}</Badge> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <Card
          title={selected ? selected.title : t('conversations.selectConversation')}
          subtitle={selected ? (
            <span className="chat-members">
              {members.map(member => (
                <span key={member.id} className="chat-member">
                  <Avatar name={member.name} src={member.avatarUrl} size={22} />
                  <span>{member.name}</span>
                  <small>{roleLabel(member.role)}</small>
                </span>
              ))}
            </span>
          ) : ''}
          padded={false}
          actions={selected ? (
            <span className="row-actions">
              {supabaseClient ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Phone}
                    disabled={!isDirect || callStatus !== 'idle'}
                    onClick={() => startCall('audio')}
                  >
                    {t('conversations.callAudio')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Video}
                    disabled={!isDirect || callStatus !== 'idle'}
                    onClick={() => startCall('video')}
                  >
                    {t('conversations.callVideo')}
                  </Button>
                </>
              ) : null}
              <Button size="sm" variant="ghost" icon={Trash2} onClick={removeConversation}>
                {t('conversations.deleteConversation')}
              </Button>
            </span>
          ) : null}
        >
          {!selected ? <Empty text={t('conversations.selectConversation')} /> : (
            <div className="chat">
              {callStatus === 'incoming' && incomingCall ? (
                <div className="inline-summary call-banner" role="alert">
                  <strong>{t('conversations.incomingCall')}</strong>
                  <Button size="sm" icon={Phone} onClick={acceptCall}>{t('conversations.acceptCall')}</Button>
                  <Button size="sm" variant="ghost" icon={PhoneOff} onClick={declineCall}>{t('conversations.declineCall')}</Button>
                </div>
              ) : null}
              {callStatus !== 'idle' ? (
                <div className="call-panel">
                  {callKind === 'video' ? (
                    <>
                      <video ref={localVideoRef} autoPlay muted playsInline className="call-video local" />
                      <video ref={remoteVideoRef} autoPlay playsInline className="call-video remote" />
                    </>
                  ) : (
                    <p className="muted small">{callStatus === 'connected' ? t('conversations.callAudio') : t('conversations.incomingCall')}</p>
                  )}
                  <Button size="sm" variant="danger" icon={PhoneOff} onClick={() => cleanupCall(true)}>{t('conversations.endCall')}</Button>
                </div>
              ) : null}
              <div className="chat-body" ref={bottomRef}>
                {messages.length === 0 ? <Empty text={t('conversations.noMessages')} /> : messages.map(message => {
                  const mine = message.senderId === user.id
                  const sender = (db.users || []).find(item => item.id === message.senderId)
                  const editing = editingId === message.id
                  const attachmentSrc = message.attachmentUrl || message.attachmentDataUrl || ''
                  return (
                    <div key={message.id} className={`bubble ${mine ? 'mine' : ''}`}>
                      <div className="bubble-head">
                        <Avatar name={mine ? user.name : message.senderName} src={mine ? user.avatarUrl : sender?.avatarUrl} size={26} />
                        <strong>{mine ? t('conversations.you') : message.senderName}</strong>
                        <small>
                          {sender ? roleLabel(sender.role) : ''}
                          {' · '}
                          {new Date(message.createdAt).toLocaleString()}
                        </small>
                      </div>
                      {editing ? (
                        <div className="bubble-edit">
                          <Input value={editDraft} onChange={event => setEditDraft(event.target.value)} />
                          <div className="row-actions">
                            <Button size="sm" onClick={() => saveEdit(message)}>{t('conversations.saveEdit')}</Button>
                            <Button size="sm" variant="ghost" onClick={cancelEdit}>{t('common.cancel')}</Button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          {message.body ? <p>{message.body}</p> : null}
                          {message.attachmentKind && attachmentSrc ? (
                            message.attachmentKind === 'image'
                              ? <img className="chat-media" src={attachmentSrc} alt={message.attachmentName || ''} loading="lazy" />
                              : message.attachmentKind === 'video'
                                ? <video className="chat-media" src={attachmentSrc} controls preload="metadata" />
                                : <audio className="chat-media" src={attachmentSrc} controls preload="metadata" />
                          ) : null}
                        </div>
                      )}
                      <div className="bubble-foot">
                        <span className="bubble-read">
                          {message.editedAt ? `${t('conversations.edited')} · ` : ''}
                          {isReadByOthers(message) ? t('common.read') : t('common.unread')}
                        </span>
                        {!editing ? (
                          <span className="row-actions">
                            {mine ? (
                              <button className="icon-btn" title={t('conversations.editMessage')} onClick={() => startEdit(message)}>
                                <Pencil size={13} />
                              </button>
                            ) : null}
                            <button className="icon-btn danger" title={t('conversations.deleteMessage')} onClick={() => removeMessage(message)}>
                              <Trash2 size={13} />
                            </button>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
              {canDo('conversations.write') ? (
                <form className="chat-compose" onSubmit={send}>
                  <label className="icon-btn" title={t('conversations.attachFile')} aria-label={t('conversations.attachFile')}>
                    <Paperclip size={17} />
                    <input
                      type="file"
                      accept="image/*,video/*,audio/*"
                      hidden
                      onChange={async event => {
                        const ready = await attachmentFromFile(event.target.files?.[0] || null)
                        event.target.value = ''
                        if (ready) setPendingAttachment(ready)
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-btn"
                    title={t(recording ? 'conversations.stopRecording' : 'conversations.recordVoice')}
                    aria-label={t(recording ? 'conversations.stopRecording' : 'conversations.recordVoice')}
                    onClick={toggleRecording}
                  >
                    {recording ? <Square size={16} /> : <Mic size={17} />}
                  </button>
                  {pendingAttachment ? (
                    <span className="muted small" style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pendingAttachment.fileName}
                      <button
                        type="button"
                        className="icon-btn"
                        title={t('conversations.removeAttachment')}
                        aria-label={t('conversations.removeAttachment')}
                        onClick={() => setPendingAttachment(null)}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ) : null}
                  <Input value={draft} onChange={e => setDraft(e.target.value)} placeholder={t('conversations.typeMessage')} />
                  <Button type="submit" icon={Send} disabled={!draft.trim() && !pendingAttachment}>{t('common.send')}</Button>
                </form>
              ) : <p className="muted small chat-compose">{t('tests.viewOnly')}</p>}
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={open}
        title={t('conversations.newConversation')}
        onClose={() => setOpen(false)}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" form="conversation-form">{t('conversations.create')}</Button>
          </>
        )}
      >
        <form id="conversation-form" className="form-stack" onSubmit={create}>
          <Field label={t('conversations.type')} required>
            <Select value={type} onChange={event => changeType(event.target.value)}>
              <option value="direct">{t('conversations.direct')}</option>
              <option value="group">{t('conversations.group')}</option>
            </Select>
          </Field>
          <Field label={t('conversations.titleField')} required={type === 'group'}>
            <Input value={title} onChange={e => setTitle(e.target.value)} required={type === 'group'} />
          </Field>
          <Field label={t('conversations.participants')} required>
            <p className="muted small">
              <Lock size={13} /> {t(type === 'direct' ? 'conversations.directHelp' : 'conversations.groupHelp')}
            </p>
            <Input
              value={memberSearch}
              onChange={event => setMemberSearch(event.target.value)}
              placeholder={t('conversations.searchMembers')}
              aria-label={t('conversations.searchMembers')}
            />
            {colleagues.length === 0 ? <p className="muted small">{t('conversations.noActiveMembers')}</p> : filteredColleagues.length === 0 ? <p className="muted small">{t('common.noData')}</p> : (
              <div className="participant-list">
                {filteredColleagues.map(colleague => (
                  <label key={colleague.id} className="check-row">
                    <input
                      type={type === 'direct' ? 'radio' : 'checkbox'}
                      name={type === 'direct' ? 'direct-participant' : undefined}
                      checked={participants.includes(colleague.id)}
                      onChange={() => toggleParticipant(colleague.id)}
                    />
                    <Avatar name={colleague.name} src={colleague.avatarUrl} size={26} />
                    <span>{colleague.name} — {roleLabel(colleague.role)}{colleague.email ? ` · ${colleague.email}` : ''}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>
          <p className="muted small"><ShieldCheck size={14} /> {t('conversations.activeMemberOnly')}</p>
          {formError ? <div className="form-error">{formError}</div> : null}
        </form>
      </Modal>
    </div>
  )
}
