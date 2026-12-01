import Swal from 'sweetalert2';
import 'sweetalert2/dist/sweetalert2.min.css';
import './zenit-alerts.css';

export function showInventoryAlert(success: boolean, message: string, target?: HTMLElement, duplicate = false) {
  return Swal.fire({
    icon: duplicate ? 'info' : success ? 'success' : 'error',
    titleText: duplicate ? 'Registro ya realizado' : success ? 'Registro exitoso' : 'No se pudo completar la operación',
    text: message,
    confirmButtonText: 'Entendido',
    timer: success ? 2000 : undefined,
    timerProgressBar: success,
    showConfirmButton: !success,
    confirmButtonColor: '#218862',
    background: '#202c31',
    color: '#edf3f3',
    target: target ?? document.body,
    heightAuto: false,
    keydownListenerCapture: true,
    returnFocus: true,
    customClass: { container: 'zenit-swal-container' },
    showClass: { popup: '', backdrop: '' },
    hideClass: { popup: '', backdrop: '' },
  });
}
