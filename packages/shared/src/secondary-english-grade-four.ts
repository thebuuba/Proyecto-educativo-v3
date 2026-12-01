import {createUpperEnglishProvider,type UpperEnglishEvidence} from './secondary-english-upper-task'
import type {ContextualTopicCriterion} from './secondary-topic-criteria'
import {requestedGradeFourGrammar,gradeFourGrammarCriterion} from './secondary-english-grade-four-grammar'
import {requestedGradeFourLexicon,gradeFourLexicalCriterion,withoutGradeFourLexicalTargets} from './secondary-english-grade-four-lexicon'
import {requestedGradeFourStrategies,gradeFourStrategyCriteria} from './secondary-english-grade-four-strategies'
import {gradeFourGenreCriteria} from './secondary-english-grade-four-genres'
import {gradeFourContextCriteria} from './secondary-english-grade-four-context'
import {englishAlternativeGroups} from './secondary-english-grammar'
import {englishProfileWithoutNarration} from './secondary-english-task-text'

export const englishGradeFourModule={id:'ingles-comunicacion-4',grade:4,subjectCode:'ING',pdfPages:[158,159,160,161,162],policy:'COMMON_FOURTH_GRADE_DEFINED_FAMILIES_CONTEXT_COMPOSITION_REVIEW_PENDING_V3'}
const row=(id:string,title:string,levels:NonNullable<ContextualTopicCriterion['progressionLevels']>,weight=4):ContextualTopicCriterion=>({templateId:`ing-4-${id}`,title,observable:levels[0],progressionLevels:levels,weight})
const asks=/\b(?:solicit(?:ar(?:an)?|an|en|ando)|pedir(?:an)?|pid(?:an|en|iendo))\b/
const offers=/\b(?:ofrec(?:er(?:an)?|en|eran|iendo)|compart(?:ir(?:an)?|an|en|iendo)|intercambi(?:ar(?:an)?|an|en|ando))\b/
export function requestedGradeFourFunctions(raw:string){
 const text=withoutGradeFourLexicalTargets(raw)
 const ids:string[]=[]
 if((asks.test(text)||offers.test(text))&&/\binformacion\b/.test(text))ids.push('information')
 if(/\b(?:prediccion(?:es)?|predecir\w*|predeciran)\b/.test(text))ids.push('prediction')
 if(/\b(?:anuncios?|anunci\w*)\b/.test(text))ids.push('announcement')
 if(/\bproblemas?\b/.test(text)&&/\b(?:motivos?|causas?|explic\w*)\b/.test(text))ids.push('problem-causes')
 if(/\b(?:deseos?|esperanzas?)\b/.test(text))ids.push('wishes')
 if(/\b(?:planes?|plan futuro)\b|\bplanific\w* (?:las )?actividades futuras\b/.test(text))ids.push('plans')
 if(/\bnoticias?\b/.test(text))ids.push('news')
 if(/\b(?:experiencias?|relatos?|narracion(?:es)?)\b/.test(text)&&!/\bvocabulario de experiencias\b/.test(text)&&!englishProfileWithoutNarration(text))ids.push('experience')
 const askingOpinion=/\b(?:pedir(?:an)?|pidan|solicitar(?:an)?) (?:una |las )?opinion(?:es)?\b/.test(text)
 if(/\b(?:opinion(?:es)?|puntos? de vista)\b/.test(text)&&(!askingOpinion||/\b(?:expres\w*|comunic\w*|dar(?:an)?) (?:su |la )?(?:opinion(?:es)?|propia|suya)\b/.test(text)))ids.push('opinion')
 const route=/\bindicaciones\b/.test(text)&&/\b(?:llegar|lugar|recorrido|ruta|croquis)\b/.test(text)
 if(route)ids.push('directions')
 if(/\binstrucciones\b/.test(text)||!route&&/\bindicaciones\b/.test(text))ids.push('instructions')
 return ids
}
export function fourthGradeEnglishContent(task:UpperEnglishEvidence){
 const {text,mode}=task,receptive=['reading','listening','analysis','comparison','research'].includes(mode),source=mode==='listening'?'mensaje escuchado':'texto disponible'
 const cultural=requestedGradeFourStrategies(task.requirementText,mode).some(f=>f.id==='cultural-comparison')
 const functionRows=(cultural?[]:task.functions).map(id=>{
  if(!receptive&&['instructions','directions'].includes(id)&&asks.test(text)&&!/\b(?:dar(?:an)?|dan|den|comunic(?:ar(?:an)?|an|en)|ofrecer(?:an)?)\b/.test(text)){
   const target=id==='instructions'?'la tarea y los pasos que necesita aclarar':'el destino y la referencia del recorrido que necesita aclarar'
   return row(id,'Solicitud pertinente de '+(id==='instructions'?'instrucciones':'indicaciones'),[
    `Solicita en inglés ${id==='instructions'?'instrucciones':'indicaciones'}, precisando ${target} en la situación proporcionada.`,
    'La solicitud se comprende y se relaciona con la situación; una referencia necesita precisión.',
    'Formula una solicitud general sin precisar la información que necesita para continuar.',
    'La solicitud cambia la tarea o el destino y pide información incompatible con la situación.',
    'No se reconoce una solicitud pertinente de la información necesaria para la situación dada.',
   ])
  }
  switch(id){
   case 'information':{
    const ask=asks.test(text),offer=offers.test(text)
    if(!receptive&&ask&&!offer)return row(id,'Solicitud de información',[
     'Solicita en inglés la información de la situación proporcionada mediante una pregunta que precisa qué dato necesita conocer.',
     'La pregunta permite reconocer la información solicitada; una referencia al dato necesita precisión.',
     'Formula una pregunta general, pero deja imprecisa parte de la información que necesita conocer.',
     'La pregunta solicita otro dato o se refiere a una situación incompatible con la proporcionada.',
     'No se reconoce una pregunta pertinente para solicitar la información indicada.',
    ])
    if(!receptive&&offer&&!ask)return row(id,'Información ofrecida pertinente',[
     'Ofrece en inglés la información solicitada de la situación proporcionada, relacionando los datos que permiten comprender lo comunicado.',
     'La información responde a la situación; una referencia a los datos necesita precisión.',
     'Ofrece datos aislados y deja sin comunicar parte de la información solicitada.',
     'Ofrece información de otro asunto o atribuye a la situación datos incompatibles con los proporcionados.',
     'No se reconoce información ofrecida pertinente para la situación solicitada.',
    ])
    const action=ask&&offer?'Solicita y ofrece':ask?'Solicita':'Ofrece'
    return row(id,'Información vinculada con la pregunta',[
     receptive?`Relaciona la pregunta y la información solicitada u ofrecida en el ${source} en inglés con la situación indicada.`:`${action} en inglés la información de la situación proporcionada, relacionando la pregunta y la respuesta con los datos necesarios para continuar el intercambio.`,
     'La pregunta y la información se relacionan; una referencia a los datos de la situación necesita precisión.',
     'Comunica información aislada, pero deja sin relacionar parte de la pregunta o respuesta solicitada.',
     'La pregunta o respuesta cambia la información o el referente de la situación proporcionada.',
     'No se reconoce información pertinente para la pregunta o respuesta solicitada.',
    ])
   }
   case 'prediction':return row(id,'Predicción relacionada con los indicios',[
    receptive?`Relaciona la predicción del ${source} en inglés con los indicios y distingue el resultado posible de un hecho confirmado.`:'Comunica en inglés la predicción solicitada, vinculando el resultado posible con los indicios proporcionados y distinguiéndolo de un hecho confirmado.',
    'La predicción responde a los indicios principales; una relación con el resultado necesita precisión.',
    'Menciona un resultado posible sin relacionarlo claramente con los indicios de la situación.',
    'Predice un resultado incompatible con los indicios o lo presenta como un hecho ya sucedido.',
    'No se reconoce una predicción relacionada con los indicios proporcionados.',
   ])
   case 'announcement':{
    const details=[/\bdia\b|fecha/.test(text)?'el día':'',/\bhora\b/.test(text)?'la hora':'',/\blugar\b/.test(text)?'el lugar':''].filter(Boolean).join(', ')
    return row(id,'Información de lo que se anuncia',[
     receptive?`Identifica qué se anuncia en el ${source} en inglés y relaciona los datos solicitados.`:`Comunica en inglés qué se anuncia${details?' e incluye '+details+' proporcionados':' y los datos solicitados de la situación proporcionada'}, permitiendo reconocer lo anunciado.`,
     'Se reconoce lo anunciado y los datos principales; una referencia necesita precisión.',
     'Comunica datos aislados sin establecer claramente qué se anuncia o qué información le corresponde.',
     'Cambia lo anunciado o atribuye a la situación datos incompatibles con los proporcionados.',
     'No se reconoce un anuncio relacionado con la situación indicada.',
    ])
   }
   case 'problem-causes':return row(id,'Problema relacionado con sus causas',[
    receptive?`Relaciona el problema del ${source} en inglés con sus motivos o causas y con los hechos que lo explican.`:'Explica en inglés el problema del personaje o situación proporcionados, relacionando lo ocurrido con la causa o motivo que lo explica.',
    'El problema se relaciona con su causa principal; una referencia entre los hechos necesita precisión.',
    'Menciona el problema y motivos aislados sin aclarar cómo se relacionan.',
    'Confunde el problema con su causa o atribuye motivos incompatibles con los hechos proporcionados.',
    'No se reconoce una explicación que relacione el problema con sus motivos o causas.',
   ])
   case 'wishes':return row(id,'Deseos diferenciados de hechos confirmados',[
    receptive?`Reconoce los deseos o esperanzas del referente en el ${source} en inglés y los distingue de un hecho confirmado.`:'Expresa en inglés los deseos o esperanzas del referente indicado, distinguiendo lo deseado de un resultado confirmado.',
    'Se comprende lo deseado; una referencia al resultado esperado necesita precisión.',
    'Menciona resultados posibles, pero no precisa qué desea o espera el referente.',
    'Presenta como sucedido o confirmado un resultado que el referente solo desea o espera.',
    'No se reconocen deseos o esperanzas relacionados con la situación indicada.',
   ])
   case 'plans':{
    const details=[/\bdia\b|fecha/.test(text)?'el día':'',/\bhora\b/.test(text)?'la hora':'',/\blugar\b/.test(text)?'el lugar':''].filter(Boolean).join(' y ')||'la información solicitada'
    return row(id,'Plan futuro relacionado con la situación',[
     receptive?`Identifica la acción propuesta y ${details} del plan futuro en el ${source} en inglés.`:`Comunica en inglés la acción propuesta y ${details} del plan futuro solicitado, vinculándolos con la situación proporcionada.`,
     'El plan futuro se comprende; una referencia necesaria para realizarlo necesita precisión.',
     'Menciona una acción futura sin relacionar parte de la información solicitada del plan.',
     'Cambia la acción o los datos del plan y comunica una situación futura diferente de la indicada.',
     'No se reconoce un plan futuro relacionado con la situación solicitada.',
    ])
   }
   case 'news':return row(id,'Acontecimiento y datos de la noticia',[
    receptive?`Identifica el acontecimiento de la noticia en el ${source} en inglés y relaciona sus datos solicitados.`:'Comunica en inglés el acontecimiento de la noticia, relacionando sus datos según la situación proporcionada.',
    'El acontecimiento y los datos principales se comprenden; una referencia necesita precisión.',
    'Menciona datos aislados sin establecer qué acontecimiento se comunica.',
    'Cambia el acontecimiento o atribuye a la noticia datos incompatibles con la situación proporcionada.',
    'No se reconoce una noticia relacionada con el acontecimiento y los datos proporcionados.',
   ])
   case 'experience':return row(id,'Experiencia y secuencia de acontecimientos',[
    receptive?`Relaciona los acontecimientos de la experiencia en el ${source} en inglés en una secuencia comprensible.`:'Relata en inglés la experiencia indicada en la tarea, enlazando sus acontecimientos en una secuencia que permite seguir lo ocurrido.',
    'La experiencia y su secuencia se comprenden; una relación entre acontecimientos necesita precisión.',
    'Comunica acontecimientos aislados, pero omite relaciones necesarias para seguir la experiencia.',
    'Cambia la relación entre acontecimientos y altera la experiencia solicitada.',
    'No se reconocen acontecimientos relacionados con la experiencia indicada.',
   ])
   case 'opinion':{
    if(mode==='comparison')return row(id,'Contraste de los puntos de vista de los textos',[
     `Contrasta los puntos de vista de los textos en inglés y sustenta sus semejanzas y diferencias${/razon|justific\w*/.test(text)?' con las razones expuestas':' con la información proporcionada'}.`,
     'Establece un contraste pertinente entre los puntos de vista; una relación con la información que lo sustenta necesita precisión.',
     'Enumera los puntos de vista, pero deja sin relacionar las semejanzas o diferencias solicitadas.',
     'El contraste atribuye a los textos puntos de vista o razones incompatibles con la información proporcionada.',
     'No aporta un contraste reconocible entre los puntos de vista de los textos disponibles.',
    ])
    return row(id,'Opinión relacionada con la situación',[
    receptive?`Reconoce la opinión del ${source} en inglés${/razon|justific\w*/.test(text)?' y la relaciona con la razón que la sustenta':''}.`:`Comunica en inglés su opinión sobre la situación proporcionada${/razon|justific\w*/.test(text)?' y la relaciona con la razón solicitada':''}.`,
    'La opinión se comprende; una referencia a la situación necesita precisión.',
    'Menciona expresiones de opinión sin establecer claramente el punto de vista sobre la situación.',
    'Atribuye a la situación un punto de vista incompatible con la información proporcionada.',
    'No se reconoce una opinión relacionada con la situación indicada.',
   ])}
   case 'directions':return row(id,'Indicaciones del recorrido señalado',[
    receptive?`Relaciona las indicaciones del ${source} en inglés con el recorrido y el lugar señalados.`:`${asks.test(text)?'Solicita y comunica':'Comunica'} en inglés indicaciones que permiten seguir el recorrido hacia el lugar señalado en el croquis o situación proporcionados.`,
    'Se reconoce el recorrido; una referencia de orientación necesita precisión.',
    'Menciona lugares o referencias aisladas sin enlazarlos para seguir el recorrido.',
    'Las indicaciones cambian el recorrido o conducen a otro lugar.',
    'No se reconocen indicaciones relacionadas con el recorrido solicitado.',
   ])
   case 'instructions':return row(id,'Pasos de las instrucciones solicitadas',[
    receptive?`Relaciona los pasos de las instrucciones del ${source} en inglés con su orden y con la tarea indicada.`:'Comunica en inglés los pasos de las instrucciones solicitadas en un orden que permite seguir la tarea indicada.',
    'Los pasos permiten seguir la tarea; una relación entre acciones necesita precisión.',
    'Menciona pasos aislados sin enlazar una acción necesaria para seguir la tarea.',
    'Cambia el orden necesario o la acción indicada y altera las instrucciones.',
    'No se reconocen pasos relacionados con las instrucciones solicitadas.',
   ])
   default:throw new Error('Función de cuarto no definida.')
  }
 })
 const matches:Record<string,string>={wishes:'deseos?|esperanzas?',plans:'planes?|plan futuro',information:'informacion',prediction:'predicciones?|prediccion',announcement:'anuncios?', 'problem-causes':'problemas?',news:'noticias?',experience:'experiencias?|relatos?|narraciones?',opinion:'opiniones?|opinion|puntos? de vista',directions:'indicaciones',instructions:'instrucciones'}
 const rows=englishAlternativeGroups(task.requirementText,functionRows.map(c=>({...c,id:c.templateId.slice('ing-4-'.length),match:matches[c.templateId.slice('ing-4-'.length)]}))).map(group=>{
  if(group.length===1){const {id,match,...criterion}=group[0];void id;void match;return criterion}
  return row(group.map(c=>c.id).join('-or-'),group.map(c=>c.title).join(' o '),[0,1,2,3,4].map(i=>group.map(c=>`${c.progressionLevels![i]}`).join(' / ')+' Se valora únicamente la alternativa elegida.') as NonNullable<ContextualTopicCriterion['progressionLevels']>)
 })
 rows.push(...requestedGradeFourGrammar(task.requirementText).map(f=>gradeFourGrammarCriterion(f,task.requirementText,mode)))
 const lexical=requestedGradeFourLexicon(task.requirementText).filter(f=>f.category!=='expression'||/\bexpresiones\b/.test(task.requirementText)||!['opinion','news'].includes(f.id)||!task.functions.includes(f.id))
 rows.push(...lexical.map(f=>gradeFourLexicalCriterion(f,task.requirementText,mode)))
 rows.push(...gradeFourStrategyCriteria(task.requirementText,mode))
 rows.push(...gradeFourContextCriteria(task,rows))
 rows.push(...gradeFourGenreCriteria(task.requirementText,mode,rows))
 if(!rows.length)return rows
 if(mode==='interaction'||mode==='writing'&&/\b(?:responder\w*|respuesta|intercambi\w*)\b/.test(task.requirementText))rows.push(row('interaction','Respuesta que sostiene el intercambio',[
  'Relaciona su respuesta en inglés con lo dicho por el interlocutor y aporta información pertinente que permite sostener el intercambio.',
  'La respuesta permite continuar el intercambio; una referencia necesita aclaración.',
  'Responde a parte de la intervención y deja información necesaria sin relacionar.',
  'Responde a un asunto diferente y cambia el sentido de la intervención del interlocutor.',
  'No se reconoce una respuesta pertinente que permita continuar el intercambio.',
 ],3))
 const preparationOnly=/\b(?:planific\w*|ensay\w*)\b/.test(task.requirementText)&&!/\b(?:present(?:ar|aran|an|en)|expon\w*|comunic\w*|escrib\w*|redact\w*)\b/.test(task.requirementText)
 const messageRequested=/\b(?:mensaje|texto|parrafo|discurso)\b/.test(task.requirementText)||rows.some(c=>c.templateId.includes('-genre-'))
 const standaloneItem=!messageRequested&&(/\b(?:oraciones|frases|enunciados) independientes\b/.test(task.requirementText)||mode==='writing'&&/\bpreguntas?\b/.test(task.requirementText))
 if(!receptive&&mode!=='audiovisual'&&!preparationOnly&&!standaloneItem)rows.push(mode==='writing'?row('written','Mensaje escrito estructurado y comprensible',[
  'Organiza en inglés las ideas del mensaje escrito con una estructura y conectores que permiten seguir la información y el propósito solicitados; los errores aislados no impiden comprenderlo.',
  'El mensaje escrito se comprende; una relación entre ideas necesita revisión.',
  'Comunica ideas aisladas sin establecer varias relaciones necesarias para seguir el mensaje.',
  'La organización o las expresiones cambian el sentido del mensaje solicitado.',
  'No se reconoce un mensaje escrito relacionado con el propósito de la tarea.',
 ],3):row('intelligibility','Discurso oral sostenido y comprensible',[
  'Comunica en inglés un discurso sencillo y sostenido que enlaza las ideas para seguir el mensaje; las pausas y reformulaciones no impiden comprender la información solicitada.',
  'Las ideas principales se comprenden; una relación o expresión necesita aclaración.',
  'Se comprenden expresiones aisladas, pero varias relaciones necesarias para seguir el discurso quedan ambiguas.',
  'La organización o las expresiones cambian el sentido de las ideas que se comunican.',
  'No se reconoce un mensaje oral relacionado con el propósito solicitado con los apoyos acordados.',
 ],3))
 return rows
}
const provider=createUpperEnglishProvider({grade:4,functions:requestedGradeFourFunctions,criteria:fourthGradeEnglishContent})
export const commonFourthGradeEnglish=provider.common
export const resolveFourthGradeEnglishTask=provider.resolve
