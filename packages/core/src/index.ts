export * from './types';
export * from './util';
export * from './templates';
export * from './grading';
export * from './seed';
export * from './portal';
export * from './seating';
export * from './questions';
export * from './pastPapers';
export * from './transport';

/** Portal methods callable over the API. Each takes (actor, ...args). */
export const RPC_METHODS = ['listHalls', 'addHall', 'updateHall', 'removeHall', 'examGrades', 'reportCardList', 'reportCardByKey', 'setExamTiming', 'teacherInsights', 'listExamPlans', 'getExamPlan', 'createExamPlan', 'updateExamPlan', 'deleteExamPlan', 'savePaper', 'removePaper', 'allotSeats', 'moveSeat', 'publishExamPlan', 'setTicketHold', 'myExams', 'substitutions', 'setExamCoordinator', 'getStaffAttendance', 'markStaffAttendance', 'staffAttendanceMonth', 'applyLeave', 'withdrawLeave', 'listLeave', 'decideLeave', 'setPeriod', 'resetTimetable', 'setSubjectTeacher', 'updateStudent', 'removeStudent', 'listFormerStudents', 'restoreStudent', 'removeActivity', 'removeObservation', 'updateTeacher', 'removeTeacher', 'listFormerTeachers', 'restoreTeacher', 'addClass', 'updateClass', 'removeClass', 'updateHomework', 'deleteHomework', 'listOnlineTests', 'getOnlineTest', 'onlinePaper', 'createOnlineTest', 'updateOnlineTest', 'extendOnlineTest', 'closeOnlineTest', 'deleteOnlineTest', 'submitOnlineTest', 'listBooks', 'addBookLink', 'startBookUpload', 'sendBookPart', 'finishBookUpload', 'updateBook', 'removeBook', 'readBookPart', 'listPastPapers', 'uploadPastPaper', 'deletePastPaper', 'importantQuestions', 
  'me', 'listSchools', 'createSchool', 'getSchool', 'updateSchool',
  'listClasses', 'listStudents', 'getStudent', 'addActivity', 'addObservation', 'setInterests',
  'getAttendance', 'markAttendance', 'listHomework', 'createHomework', 'submitHomework', 'withdrawHomework', 'listSubmissions', 'reviewSubmission',
  'addStudent', 'addTeacher', 'teacherOverview', 'classResults', 'timetable',
  'listExams', 'createExam', 'updateExam', 'deleteExam', 'getExam', 'saveMarks', 'publishExam',
  'uploadScript', 'gradeScripts', 'reviewScript', 'gradingAgreement', 'startClassPdf', 'sendClassPdfPart', 'finishClassPdf', 'classPdfStatus', 'setAnswerKeys',
  'transportSetup', 'saveBus', 'removeBus', 'addDriver', 'updateDriver', 'removeDriver', 'saveRoute', 'removeRoute', 'transportToday', 'changeRun', 'cancelChange', 'endTripByOffice', 'allRoutes', 'myBus',
  'myRoutes', 'startTrip', 'sendLocation', 'endTrip', 'savePushSubscription', 'removePushSubscription',
  'dashboard', 'examNames', 'reportCard', 'sendReportCards', 'listMessages', 'listAudit', 'listStaff',
] as const;

export type RpcMethod = (typeof RPC_METHODS)[number];

/**
 * A bus driver may call only these. Many older methods check school and treat any role that is not a
 * teacher, parent or student like the principal, so drivers are kept out of everything else here.
 */
export const DRIVER_METHODS: readonly RpcMethod[] = ['me', 'myRoutes', 'startTrip', 'sendLocation', 'endTrip', 'savePushSubscription', 'removePushSubscription'];
/** True when this user may call this method over the API. */
export function rpcAllowed(role: string, method: string): boolean {
  if (!(RPC_METHODS as readonly string[]).includes(method)) return false;
  return role !== 'driver' || (DRIVER_METHODS as readonly string[]).includes(method);
}
