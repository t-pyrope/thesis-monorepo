import json, re, csv
from pathlib import Path
from xml.sax.saxutils import escape
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.enums import TA_LEFT

OUT=Path('output/pdf/ollama-comparison-2026-10-17')
pdfmetrics.registerFont(TTFont('Arial','/System/Library/Fonts/Supplemental/Arial.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Bold','/System/Library/Fonts/Supplemental/Arial Bold.ttf'))
styles=getSampleStyleSheet()
for s in styles.byName.values(): s.fontName='Arial'; s.leading=14
styles['Normal'].fontSize=10
styles['Title'].fontName='Arial-Bold';styles['Title'].fontSize=21;styles['Title'].leading=26
styles['Heading2'].fontName='Arial-Bold';styles['Heading2'].fontSize=13;styles['Heading2'].leading=17
def p(text,style='Normal'):return Paragraph(escape(str(text)).replace('\n','<br/>'),styles[style])
def table(rows,widths=None):
 t=Table([[p(v) for v in row] for row in rows],colWidths=widths or [310,175],hAlign='LEFT')
 t.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('BACKGROUND',(0,0),(-1,0),colors.HexColor('#e8eef7')),('LINEBELOW',(0,0),(-1,-1),.25,colors.HexColor('#cbd5e1')),('LEFTPADDING',(0,0),(-1,-1),7),('RIGHTPADDING',(0,0),(-1,-1),7),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]));return t
def build(file,flow):
 def footer(c,d):c.setFont('Arial',8);c.setFillColor(colors.grey);c.drawString(42,24,'Ollama / serverless / 17.10.2026');c.drawRightString(553,24,str(d.page))
 SimpleDocTemplate(str(file),pagesize=(595,842),rightMargin=42,leftMargin=42,topMargin=40,bottomMargin=42).build(flow,onFirstPage=footer,onLaterPages=footer)
def fmt(n):return '-' if n is None else f'{n:,.2f}' if isinstance(n,float) else str(n)
def seconds(n):return None if n is None else n/1000
rows=[]
order=['qwen2.5_14b-instruct','ministral-3_14b','gemma4_12b','qwen3_8b','qwen3_14b']
for file in sorted(OUT.glob('*.json'),key=lambda f:order.index(f.stem) if f.stem in order else 99):
 if file.name=='comparison.json' or file.name.endswith(('-browser-network.json','-error.json')):continue
 d=json.loads(file.read_text());model=d['model'];events=[]
 for line in file.with_suffix('.log').read_text().splitlines():
  try:events.append(json.loads(line))
  except:pass
 file.with_suffix('.metrics.jsonl').write_text(''.join(json.dumps(e,ensure_ascii=False)+'\n' for e in events))
 def ev(name):return next((e for e in events if e.get('event')==name),{})
 b=ev('analysis.backend');s=ev('analysis.request.end');a=ev('analysis.ollama.end');o=ev('analysis.ollama.result');i=ev('analysis.input');client=d['events'][0]
 attempts=[e for e in events if e.get('event')=='http.attempt.start']
 counts={direction:sum(e.get('direction')==direction for e in attempts) for direction in ['backend_to_ollama','backend_to_upstash','backend_to_openai']}
 row={'model':model,'status':d['status'],'clientSeconds':seconds(client.get('clientResponseMs') or client.get('elapsedUntilFailureMs')),'backendSeconds':seconds(b.get('backendProcessingMs')),'ollamaSeconds':seconds(a.get('callDurationMs')),'requestBytes':b.get('browserRequestBodyBytes'),'responseBytes':b.get('backendResponseBodyBytes'),'receivedBytes':client.get('responseBodyBytes'),'encodedResponseBytes':client.get('encodedResponseBodyBytes'),'ollamaSentBytesApprox':a.get('approximateBytesSent'),'ollamaReceivedBytesApprox':a.get('approximateBytesReceived'),**counts,'promptTokens':o.get('promptEvalCount'),'outputTokens':o.get('evalCount'),'valid':s.get('success',False)}
 rows.append(row)
 flow=[p(model,'Title'),p('Результат запуска и измерения','Heading2'),p('Документ: zaverecna_prace (6).pdf. Профиль: czu.pef.bakalarka. Задание: пустое. Один последовательный запуск, без прогрева. Контекст 32768, temperature 0, thinking по умолчанию модели. Полный текст 40 страниц передан без сокращения.'),Spacer(1,12)]
 if d['status']=='interrupted':
  flow += [p('Запуск прерван пользователем. Время ниже - ожидание до остановки, а не время успешного анализа. Итоговый ответ модели и конечные серверные метрики не получены.'),Spacer(1,12),table([['Метрика','Значение'],['Начало (UTC)',d['startedAt']],['Остановка (UTC)',d['finishedAt']],['Ожидание до остановки, секунд',fmt(row['clientSeconds'])],['HTTP-попытки к Ollama / Upstash / OpenAI',f"{counts['backend_to_ollama']} / {counts['backend_to_upstash']} / {counts['backend_to_openai']}"],['Входной текст, страниц',i.get('documents',[{}])[0].get('pages')],['Входной JSON, байт',i.get('inputBytes')],['Итоговый HTTP-статус','Не получен'],['Выходные токены / байты','Не получены']]),Spacer(1,12),p(d['result']['error'])]
  build(file.with_suffix('.pdf'),flow)
  continue
 metrics=[['Метрика','Значение'],['HTTP / валидный результат',f"{d['status']} / {s.get('success',False)}"],['Начало (UTC)',d['startedAt']],['Клиент, секунд',fmt(row['clientSeconds'])],['Обработка backend, секунд',fmt(row['backendSeconds'])],['От начала до подготовки ответа, мс',fmt(b.get('backendResponsePreparationMs'))],['Вызов Ollama, секунд',fmt(row['ollamaSeconds'])],['Browser → backend: тело, байт',fmt(row['requestBytes'])],['Backend → browser: тело, байт',fmt(row['responseBytes'])],['Получено браузером, байт',fmt(row['receivedBytes'])],['Encoded response body, байт',fmt(row['encodedResponseBytes'])],['Backend → Ollama: payload, байт (оценка)',fmt(row['ollamaSentBytesApprox'])],['Ollama → backend: payload, байт (оценка)',fmt(row['ollamaReceivedBytesApprox'])],['HTTP-вызовы Ollama / Upstash / OpenAI',f"{counts['backend_to_ollama']} / {counts['backend_to_upstash']} / {counts['backend_to_openai']}"],['AI-вызовы / OpenAI-вызовы',f"{s.get('aiCallCount')} / {s.get('openaiCallCount')}"],['Входные / выходные токены',f"{o.get('promptEvalCount')} / {o.get('evalCount')}"],['Thinking, байт',fmt(o.get('thinkingBytes'))],['Причина завершения',o.get('doneReason','-')],['CPU user / system, мкс',f"{b.get('cpuUserUs')} / {b.get('cpuSystemUs')}"],['Пиковый RSS Next.js, MiB',fmt(b.get('sampledPeakRss',0)/1048576)],['Request ID',client.get('requestId')]]
 flow += [table(metrics),Spacer(1,10),p('Размеры payload не включают заголовки, TLS и транспортные накладные расходы. RSS/CPU относятся к процессу Next.js, а не к Ollama. DNS/TCP/TLS текущая система не измеряет. Один запуск не даёт статистической оценки; загрузка модели и её кеш входят в фактическое время.'),PageBreak()]
 if d['status']!=200:
  flow += [p('Ошибка анализа','Heading2'),p(ev('analysis.request.error').get('error',{}).get('message',d['result'].get('error','Неизвестная ошибка')))]
 result=next(iter(d['result'].values()),{}) if d['status']==200 else {}
 flow.append(p('Технические проверки PDF','Heading2'))
 for key,val in result.get('pdf',{}).items():
  state={True:'Соответствует',False:'Не соответствует',None:'Невозможно определить'}.get(val.get('valid'))
  block=[p(key+' - '+str(state),'Heading2'),p(val.get('message',''))]
  if val.get('details') is not None:block.append(p(json.dumps(val['details'],ensure_ascii=False)))
  block.append(Spacer(1,6));flow.append(KeepTogether(block))
 ai=result.get('ai',{})
 flow += [Spacer(1,16),p('Резюме модели','Heading2'),p(ai.get('summary',d['result'].get('error',''))),p('Обнаруженные нарушения','Heading2')]
 for v in ai.get('violations',[]):flow += [p(v['ruleId']+' - '+v['description'],'Heading2'),p('Место: '+v['location']),p(v['explanation']),Spacer(1,6)]
 if not ai.get('violations'):flow.append(p('Нет записей.'))
 flow.append(p('Невозможно определить','Heading2'))
 for v in ai.get('impossibleToDetermine',[]):flow += [p(v['ruleId'],'Heading2'),p(v['reason'])]
 flow.append(KeepTogether([p('Вопросы к защите','Heading2')]+[p(f'{n}. {q}') for n,q in enumerate(ai.get('questions',[]),1)]))
 build(file.with_suffix('.pdf'),flow)
with (OUT/'comparison.csv').open('w') as f:
 w=csv.DictWriter(f,fieldnames=rows[0].keys());w.writeheader();w.writerows(rows)
(OUT/'comparison.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2))
flow=[p('Сравнение моделей Ollama','Title'),p('Serverless • 17 октября 2026','Heading2'),p('Одинаковый документ: 40 страниц, 48 914 символов извлечённого текста. Профиль czu.pef.bakalarka. По одному последовательному запуску через Chrome и Next.js, без прогрева. num_ctx=32768, temperature=0, thinking по умолчанию модели. Отдельное задание не предоставлено.'),Spacer(1,12)]
flow += [table([['Модель','Клиент / ожидание, с','Ollama, с','HTTP']]+[[r['model'],fmt(r['clientSeconds']),fmt(r['ollamaSeconds']),'Прерван' if r['status']=='interrupted' else r['status']] for r in rows],[200,100,100,85]),Spacer(1,10),p('Gemma4:12b остановлена по указанию пользователя без завершённого ответа. Её время - ожидание до остановки; его нельзя считать длительностью успешного анализа.'),Spacer(1,14),p('Объёмы данных','Heading2'),table([['Модель','В Ollama, байт*','Из Ollama, байт*']]+[[r['model'],fmt(r['ollamaSentBytesApprox']),fmt(r['ollamaReceivedBytesApprox'])] for r in rows],[200,145,140]),Spacer(1,12),p('* Оценка JSON payload; заголовки и TLS не включены. Прочерк означает, что конечное измерение не получено. Полные сетевые метрики, технические проверки PDF и текст каждого завершённого анализа находятся в отдельных отчётах.'),Spacer(1,12),p('Условия сравнения','Heading2'),p('Это фактически измеренное время одного запуска каждой модели, включая загрузку и доступные кеши. Модели имеют разные токенизаторы и настройки thinking. Порядок запуска фиксирован и не рандомизирован. Для статистически устойчивого сравнения требуются повторные запуски. Качество содержательных выводов отдельно не оценивалось.')]
flow += [PageBreak(),p('Сетевые метрики','Title'),p('HTTP-попытки и размеры тел','Heading2'),table([['Модель','Browser → BE, байт','BE → Browser, байт','Ollama HTTP','Upstash HTTP']]+[[r['model'],fmt(r['requestBytes']),fmt(r['responseBytes']),r['backend_to_ollama'],r['backend_to_upstash']] for r in rows],[155,85,85,80,80]),Spacer(1,12),p('На каждый запуск отправлен один браузерный POST /api/analyze. На каждом сервере зафиксирована одна HTTP-попытка к Ollama. Во всех пяти запусках отсутствуют обращения к OpenAI. Для Gemma доступны события начала запросов, но конечные размеры тел не зарегистрированы.'),Spacer(1,14),p('Токены и вычислительные затраты backend','Heading2'),table([['Модель','Входные токены','Выходные токены','Backend, с']]+[[r['model'],fmt(r['promptTokens']),fmt(r['outputTokens']),fmt(r['backendSeconds'])] for r in rows],[200,95,95,95]),Spacer(1,12),p('Выходные токены учитывают генерацию модели, включая thinking при наличии. Измерения CPU и памяти в отдельных отчётах относятся к процессу Next.js. Сравнение использует текущую реализацию приложения без изменения параметров моделей.'),Spacer(1,12),p('Среда: Ollama 0.40.5; Next.js 16.3.8; Node.js 22.14.0. Хеш исходного PDF, идентификаторы моделей и параметры запуска сохранены в manifest.txt. Исходные результаты - в JSON, события измерений - в *.metrics.jsonl и логах, сводная таблица - в comparison.csv.')]
build(OUT/'comparison.pdf',flow)
print(json.dumps(rows,ensure_ascii=False,indent=2))
